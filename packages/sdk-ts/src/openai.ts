import { type AgentScope, getDefaultScope } from "./client.ts";

interface OpenAIUsage {
  // Chat Completions
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  prompt_tokens_details?: { cached_tokens?: number | null } | null;
  // Responses API
  input_tokens?: number | null;
  output_tokens?: number | null;
  input_tokens_details?: { cached_tokens?: number | null } | null;
}

type CreateFn = (params: Record<string, unknown>, ...rest: unknown[]) => PromiseLike<unknown>;

/**
 * OpenAI usage → our usage. OpenAI's prompt/input tokens INCLUDE cached ones; ours are
 * uncached input + cache reads (as Anthropic reports them), so cached tokens are split out.
 */
export function openaiUsage(u: OpenAIUsage | null | undefined) {
  const input = u?.prompt_tokens ?? u?.input_tokens ?? 0;
  const cached =
    u?.prompt_tokens_details?.cached_tokens ?? u?.input_tokens_details?.cached_tokens ?? 0;
  return {
    promptTokens: Math.max(0, input - cached),
    completionTokens: u?.completion_tokens ?? u?.output_tokens ?? 0,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

/**
 * Records `chat.completions.create` and `responses.create` as `llm` spans (request,
 * response, model, tokens). Returns the SDK's own promise untouched.
 * Streaming calls (`stream: true`) pass through untraced for now.
 */
export function wrapOpenAI<T extends object>(client: T, scope?: AgentScope): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (!value || typeof value !== "object") return value;
      if (prop === "chat")
        return new Proxy(value, {
          get(c, p, r) {
            const v = Reflect.get(c, p, r);
            return p === "completions" && v && typeof v === "object"
              ? wrapCreate(v, "openai.chat.completions.create", scope)
              : v;
          },
        });
      if (prop === "responses") return wrapCreate(value, "openai.responses.create", scope);
      return value;
    },
  });
}

function wrapCreate<R extends object>(resource: R, name: string, scope?: AgentScope): R {
  return new Proxy(resource, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== "create" || typeof value !== "function") return value;
      const create = value.bind(target) as CreateFn;
      return (params: Record<string, unknown>, ...rest: unknown[]) => {
        const s = scope ?? getDefaultScope();
        if (!s || params?.stream) return create(params, ...rest);
        const model = typeof params?.model === "string" ? params.model : undefined;
        const span = s.startSpan(name, { type: "llm", provider: "openai", model, input: params });
        const result = create(params, ...rest);
        result.then(
          (res) => {
            const r = (res ?? {}) as {
              model?: string;
              usage?: OpenAIUsage;
              choices?: { message?: unknown; finish_reason?: string }[];
              output?: unknown;
              status?: string;
              incomplete_details?: { reason?: string } | null;
            };
            span.set({ model: r.model ?? model, usage: openaiUsage(r.usage) });
            const choice = r.choices?.[0];
            span.end({
              output: choice
                ? { message: choice.message, finish_reason: choice.finish_reason }
                : {
                    output: r.output,
                    status: r.status,
                    // Same shape as chat's "length" so the truncation detector sees it.
                    ...(r.incomplete_details?.reason === "max_output_tokens"
                      ? { finish_reason: "length" }
                      : {}),
                  },
            });
          },
          (error) => {
            span.set({ model });
            span.end({ error });
          },
        );
        return result;
      };
    },
  });
}
