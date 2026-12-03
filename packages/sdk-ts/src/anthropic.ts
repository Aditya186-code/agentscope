import { type AgentScope, getDefaultScope } from "./client.ts";

interface AnthropicLikeMessage {
  model?: string;
  content?: unknown;
  stop_reason?: string | null;
  usage?: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  };
}

type CreateFn = (params: Record<string, unknown>, ...rest: unknown[]) => PromiseLike<unknown>;

/**
 * Records every `messages.create` (and `beta.messages.create`) call as an `llm` span:
 * full request params (needed for replay), response content, model, tokens.
 * Returns the SDK's own promise untouched, so `.withResponse()` etc. keep working.
 * Streaming calls (`stream: true`, `messages.stream()`) are passed through untraced for now.
 */
export function wrapAnthropic<T extends object>(client: T, scope?: AgentScope): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === "messages" && value && typeof value === "object")
        return wrapMessages(value, scope);
      if (prop === "beta" && value && typeof value === "object") {
        return new Proxy(value, {
          get(b, p, r) {
            const v = Reflect.get(b, p, r);
            return p === "messages" && v && typeof v === "object" ? wrapMessages(v, scope) : v;
          },
        });
      }
      return value;
    },
  });
}

function wrapMessages<M extends object>(messages: M, scope?: AgentScope): M {
  return new Proxy(messages, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== "create" || typeof value !== "function") return value;
      const create = value.bind(target) as CreateFn;
      return (params: Record<string, unknown>, ...rest: unknown[]) => {
        const s = scope ?? getDefaultScope();
        if (!s || params?.stream) return create(params, ...rest);

        const model = typeof params?.model === "string" ? params.model : undefined;
        const span = s.startSpan(`anthropic.messages.create`, {
          type: "llm",
          provider: "anthropic",
          model,
          input: params,
        });
        const result = create(params, ...rest);
        result.then(
          (res) => {
            const msg = res as AnthropicLikeMessage;
            const u = msg.usage ?? {};
            span.set({
              model: msg.model ?? model,
              usage: {
                promptTokens: u.input_tokens ?? 0,
                completionTokens: u.output_tokens ?? 0,
                cacheReadTokens: u.cache_read_input_tokens ?? 0,
                cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
              },
            });
            span.end({ output: { content: msg.content, stop_reason: msg.stop_reason } });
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
