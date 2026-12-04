import { IngestEvent, type SpanType } from "@agentscope/schema";
import type { AnyValue, ExportTraceServiceRequest, KeyValue, OtlpSpan } from "./types.ts";

/**
 * Maps OTLP spans to AgentScope span events. Reads the OpenTelemetry GenAI semantic
 * conventions (still "Development", so several generations of names are accepted) and
 * the other dialects frameworks emit:
 *   - OpenInference (Arize Phoenix, LlamaIndex, CrewAI, OpenAI Agents via openinference):
 *     openinference.span.kind, llm.input_messages.N.message.*, llm.token_count.*
 *   - Vercel AI SDK: ai.generateText(.doGenerate), ai.toolCall, ai.prompt*, ai.usage.*
 *   - OpenLLMetry / Traceloop: gen_ai.prompt.N.*, traceloop.span.kind, traceloop.entity.*
 *   - Claude Code / Agent SDK: claude_code.interaction → llm_request / tool (bare token names)
 *   - Claude Platform: anthropic.messages.create (SDK CLIENT + API SERVER), anthropic.session.*
 * Unknown attributes are kept as span attributes.
 */

type Attrs = Record<string, unknown>;

function value(v: AnyValue | undefined): unknown {
  if (!v) return undefined;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.boolValue !== undefined) return v.boolValue;
  if (v.intValue !== undefined) return Number(v.intValue);
  if (v.doubleValue !== undefined) return v.doubleValue;
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(value);
  if (v.kvlistValue) return attrs(v.kvlistValue.values);
  if (v.bytesValue !== undefined) return v.bytesValue;
  return undefined;
}

export function attrs(list: KeyValue[] | undefined): Attrs {
  const out: Attrs = {};
  for (const kv of list ?? []) if (kv?.key) out[kv.key] = value(kv.value);
  return out;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
};
const first = (a: Attrs, ...keys: string[]) => {
  for (const k of keys) if (a[k] !== undefined && a[k] !== null && a[k] !== "") return a[k];
  return undefined;
};
const json = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
};

/** ns since epoch (string or number) → ISO timestamp with ms precision. */
export function nanosToIso(ns: string | number | undefined): string | null {
  if (ns === undefined || ns === null || ns === "" || ns === "0" || ns === 0) return null;
  const ms = typeof ns === "number" ? ns / 1e6 : Number(BigInt(ns) / 1_000_000n);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const LLM_OPS = new Set(["chat", "text_completion", "generate_content", "completion"]);
const AGENT_OPS = new Set(["invoke_agent", "create_agent"]);

/** OpenInference span kinds. CHAIN / GUARDRAIL / EVALUATOR fall through to the default. */
const OI_KINDS: Record<string, SpanType> = {
  LLM: "llm",
  TOOL: "tool",
  AGENT: "agent",
  RETRIEVER: "retrieval",
  EMBEDDING: "retrieval",
  RERANKER: "retrieval",
};
const TRACELOOP_KINDS: Record<string, SpanType> = {
  workflow: "agent",
  agent: "agent",
  tool: "tool",
};

/** Vercel AI SDK operation: "ai.generateText.doGenerate", "ai.toolCall", "ai.streamText", … */
const vercelOp = (a: Attrs, name: string | undefined) => {
  const op = str(a["ai.operationId"]) ?? name;
  return op?.startsWith("ai.") ? op : undefined;
};

/** Claude Code span names (span.type repeats them). Hooks, permission waits → custom. */
const CLAUDE_CODE: Record<string, SpanType> = {
  "claude_code.interaction": "agent",
  "claude_code.llm_request": "llm",
  "claude_code.tool": "tool",
};

/** Claude Platform API-side span (the SDK's copy of the same request is CLIENT). */
const isServerSpan = (s: OtlpSpan) => s.kind === 2 || s.kind === "SPAN_KIND_SERVER";

function spanType(a: Attrs, isRoot: boolean, name: string | undefined): SpanType {
  if (name?.startsWith("claude_code.")) return CLAUDE_CODE[name] ?? "custom";
  if (name === "anthropic.session.turn") return "agent";
  // Messages API: the model call is counted on anthropic.messages.create; its
  // anthropic.model_request children (no operation name) would double it.
  if (name === "anthropic.model_request" && a["gen_ai.operation.name"] === undefined)
    return "custom";
  if (name === "anthropic.compaction" || name === "anthropic.session.outcome_evaluation")
    return "custom";
  const op = str(first(a, "gen_ai.operation.name", "llm.request.type"));
  if (op && LLM_OPS.has(op)) return "llm";
  if (op === "execute_tool") return "tool";
  if (op && AGENT_OPS.has(op)) return "agent";
  const oi = OI_KINDS[String(a["openinference.span.kind"] ?? "").toUpperCase()];
  if (oi) return oi;
  const tl = TRACELOOP_KINDS[String(a["traceloop.span.kind"] ?? "")];
  if (tl) return tl;
  const v = vercelOp(a, name);
  if (v) {
    // Only the inner provider call is an LLM span; the outer ai.generateText wraps it (and
    // repeats its usage), so counting both would double the cost.
    if (/\.do(Generate|Stream)$/.test(v)) return "llm";
    if (v === "ai.toolCall") return "tool";
    if (v.startsWith("ai.embed")) return "retrieval";
    return isRoot ? "agent" : "custom";
  }
  if (op === "embeddings" || a["db.system"] || a["retrieval.documents"]) return "retrieval";
  if (first(a, "gen_ai.request.model", "gen_ai.response.model", "llm.model_name")) return "llm";
  if (first(a, "gen_ai.tool.name", "mcp.method.name", "tool.name")) return "tool";
  return isRoot ? "agent" : "custom";
}

/**
 * OpenInference messages: llm.input_messages.0.message.role / .content, multi-part
 * .message.contents.N.message_content.text, and .message.tool_calls.N.tool_call.function.*.
 */
function oiMessages(a: Attrs, prefix: string) {
  type Msg = { role?: string; content?: unknown; parts: string[]; tools: Record<number, Attrs> };
  const rows: Record<number, Msg> = {};
  const head = `${prefix}.`;
  for (const [k, v] of Object.entries(a)) {
    if (!k.startsWith(head)) continue;
    const m = k
      .slice(head.length)
      .match(
        /^(\d+)\.message\.(role|content|contents\.(\d+)\.message_content\.text|tool_calls\.(\d+)\.tool_call\.function\.(name|arguments))$/,
      );
    if (!m) continue;
    rows[Number(m[1])] ??= { parts: [], tools: {} };
    const row = rows[Number(m[1])] as Msg;
    if (m[2] === "role") row.role = String(v);
    else if (m[2] === "content") row.content = json(v);
    else if (m[3] !== undefined) row.parts[Number(m[3])] = String(v);
    else if (m[4] !== undefined && m[5]) {
      row.tools[Number(m[4])] ??= {};
      (row.tools[Number(m[4])] as Attrs)[m[5]] = m[5] === "arguments" ? json(v) : v;
    }
  }
  const list = Object.keys(rows)
    .map(Number)
    .sort((x, y) => x - y)
    .map((i) => {
      const r = rows[i] as Msg;
      const tools = Object.values(r.tools);
      return {
        role: r.role ?? "user",
        content: r.content ?? (r.parts.length ? r.parts.filter(Boolean).join("\n") : ""),
        ...(tools.length ? { tool_calls: tools } : {}),
      };
    });
  return list.length ? list : undefined;
}

/** Vercel AI SDK output: the text and/or tool calls of the response. */
function vercelOutput(a: Attrs) {
  const text = a["ai.response.text"];
  const tools = json(a["ai.response.toolCalls"]);
  if (text === undefined && tools === undefined) return json(a["ai.response.object"]);
  if (tools === undefined) return text;
  return { ...(text !== undefined ? { text } : {}), tool_calls: tools };
}

/** gen_ai.prompt.0.role / gen_ai.prompt.0.content … → [{role, content}] (OpenLLMetry style). */
function indexed(a: Attrs, prefix: string): { role?: string; content?: unknown }[] | undefined {
  const rows: Record<number, { role?: string; content?: unknown }> = {};
  const re = new RegExp(`^${prefix.replace(/\./g, "\\.")}\\.(\\d+)\\.(role|content)$`);
  for (const [k, v] of Object.entries(a)) {
    const m = k.match(re);
    if (!m) continue;
    const i = Number(m[1]);
    rows[i] ??= {};
    const row = rows[i];
    if (m[2] === "role") row.role = String(v);
    else row.content = json(v);
  }
  const list = Object.keys(rows)
    .map(Number)
    .sort((x, y) => x - y)
    .map((i) => rows[i] as { role?: string; content?: unknown });
  return list.length ? list : undefined;
}

/** Messages from span events (gen_ai.user.message, gen_ai.choice, … older semconv). */
function eventMessages(s: OtlpSpan) {
  const input: { role: string; content: unknown }[] = [];
  const output: unknown[] = [];
  for (const e of s.events ?? []) {
    const ea = attrs(e.attributes);
    const m = e.name?.match(/^gen_ai\.(system|user|assistant|tool)\.message$/);
    if (m)
      input.push({ role: m[1] as string, content: json(ea.content ?? ea["gen_ai.event.content"]) });
    else if (e.name === "gen_ai.choice") output.push(json(ea.message ?? ea.content ?? ea));
    else if (e.name === "gen_ai.content.prompt")
      input.push({ role: "prompt", content: json(ea["gen_ai.prompt"]) });
    else if (e.name === "gen_ai.content.completion") output.push(json(ea["gen_ai.completion"]));
  }
  return { input: input.length ? input : undefined, output: output.length ? output : undefined };
}

const CONSUMED = new RegExp(
  [
    String.raw`gen_ai\.(prompt|completion)\.\d+\.`,
    String.raw`gen_ai\.(input|output)\.messages$`,
    String.raw`gen_ai\.system_instructions$`,
    String.raw`gen_ai\.tool\.call\.(arguments|result)$`,
    String.raw`gen_ai\.usage\.`,
    String.raw`gen_ai\.(request|response)\.model$`,
    String.raw`gen_ai\.(system|provider\.name)$`,
    String.raw`(user|enduser|session)\.id$`,
    String.raw`gen_ai\.conversation\.id$`,
    String.raw`(input|output)\.(value|mime_type)$`,
    // Claude Code / Claude Platform
    "(input|output|cache_read|cache_creation)_tokens$",
    String.raw`(user_prompt|new_context|response\.model_output|tool_input|tool_name)$`,
    String.raw`anthropic\.(session\.id|tool_result\.content)$`,
    // OpenInference
    String.raw`llm\.(input|output)_messages\.`,
    String.raw`llm\.token_count\.`,
    String.raw`llm\.(model_name|provider|system)$`,
    // Vercel AI SDK
    String.raw`ai\.prompt(\.|$)`,
    String.raw`ai\.response\.(text|toolCalls|object)$`,
    String.raw`ai\.toolCall\.(args|result|name)$`,
    String.raw`ai\.usage\.`,
    String.raw`ai\.model\.(id|provider)$`,
    String.raw`ai\.telemetry\.metadata\.(userId|sessionId)$`,
    // OpenLLMetry / Traceloop
    String.raw`traceloop\.entity\.(input|output)$`,
    String.raw`traceloop\.association\.properties\.(user_id|session_id)$`,
  ]
    .map((p) => `^${p}`)
    .join("|"),
);

/** "anthropic.messages" (Vercel) / "ANTHROPIC" (OpenInference) → "anthropic". */
function provider(a: Attrs): string | undefined {
  const p = str(
    first(
      a,
      "gen_ai.provider.name",
      "gen_ai.system",
      "llm.provider",
      "llm.system",
      "ai.model.provider",
    ),
  );
  return p?.toLowerCase().split(".")[0];
}

/**
 * Token usage in AgentScope's (Anthropic's) shape, where promptTokens excludes cached
 * tokens. OpenInference and the Vercel AI SDK report the total prompt including cache
 * reads/writes, so those are subtracted.
 */
function readUsage(a: Attrs, name: string | undefined) {
  // Claude Code: input_tokens already excludes cache reads/writes.
  if (name === "claude_code.llm_request") {
    if (a.input_tokens === undefined && a.output_tokens === undefined) return undefined;
    return {
      promptTokens: num(a.input_tokens) ?? 0,
      completionTokens: num(a.output_tokens) ?? 0,
      cacheReadTokens: num(a.cache_read_tokens) ?? 0,
      cacheWriteTokens: num(a.cache_creation_tokens) ?? 0,
    };
  }
  const gPrompt = num(first(a, "gen_ai.usage.input_tokens", "gen_ai.usage.prompt_tokens"));
  const gCompletion = num(first(a, "gen_ai.usage.output_tokens", "gen_ai.usage.completion_tokens"));
  if (gPrompt !== undefined || gCompletion !== undefined) {
    const read =
      num(
        first(a, "gen_ai.usage.cache_read.input_tokens", "gen_ai.usage.cache_read_input_tokens"),
      ) ?? 0;
    const write =
      num(
        first(
          a,
          "gen_ai.usage.cache_creation.input_tokens",
          "gen_ai.usage.cache_creation_input_tokens",
          "gen_ai.usage.cache_write.input_tokens",
        ),
      ) ?? 0;
    // Claude Platform spans count cache reads/writes inside input_tokens.
    const total = name?.startsWith("anthropic.") === true;
    return {
      promptTokens: total ? Math.max((gPrompt ?? 0) - read - write, 0) : (gPrompt ?? 0),
      completionTokens: gCompletion ?? 0,
      cacheReadTokens: read,
      cacheWriteTokens: write,
    };
  }
  const total = num(
    first(a, "llm.token_count.prompt", "ai.usage.inputTokens", "ai.usage.promptTokens"),
  );
  const completion = num(
    first(a, "llm.token_count.completion", "ai.usage.outputTokens", "ai.usage.completionTokens"),
  );
  if (total === undefined && completion === undefined) return undefined;
  const read =
    num(first(a, "llm.token_count.prompt_details.cache_read", "ai.usage.cachedInputTokens")) ?? 0;
  const write = num(a["llm.token_count.prompt_details.cache_write"]) ?? 0;
  return {
    promptTokens: Math.max((total ?? 0) - read - write, 0),
    completionTokens: completion ?? 0,
    cacheReadTokens: read,
    cacheWriteTokens: write,
  };
}

function toEvents(s: OtlpSpan, resource: Attrs): IngestEvent[] {
  const a = attrs(s.attributes);
  const id = s.spanId;
  const traceId = s.traceId;
  const start = nanosToIso(s.startTimeUnixNano);
  if (!id || !traceId || !start || /^0+$/.test(id) || /^0+$/.test(traceId)) return [];
  const parentId = s.parentSpanId && !/^0+$/.test(s.parentSpanId) ? s.parentSpanId : null;
  const type = spanType(a, parentId === null, s.name);
  const ev = eventMessages(s);

  let input: unknown;
  let output: unknown;
  const cc = s.name?.startsWith("claude_code.") === true;
  if (cc) {
    // Content only appears when the user opts in (OTEL_LOG_USER_PROMPTS, OTEL_LOG_TOOL_*).
    const shown = (v: unknown) => (v === "<REDACTED>" ? undefined : json(v));
    if (type === "agent") input = shown(a.user_prompt);
    else if (type === "llm") {
      input = shown(a.new_context);
      output = shown(a["response.model_output"]);
    } else if (type === "tool") {
      input =
        shown(a.tool_input) ??
        (a.full_command !== undefined
          ? { command: a.full_command }
          : a.file_path !== undefined
            ? { file_path: a.file_path }
            : undefined);
      const out = (s.events ?? []).find((e) => e.name === "tool.output");
      if (out) {
        const oa = attrs(out.attributes);
        output = first(oa, "output", "content", "diff");
      }
    }
  } else if (type === "tool") {
    input = json(
      first(
        a,
        "gen_ai.tool.call.arguments",
        "ai.toolCall.args",
        "input.value",
        "traceloop.entity.input",
      ),
    );
    output = json(
      first(
        a,
        "gen_ai.tool.call.result",
        "ai.toolCall.result",
        "output.value",
        "traceloop.entity.output",
        "anthropic.tool_result.content",
      ),
    );
  } else {
    const messages =
      json(a["gen_ai.input.messages"]) ??
      indexed(a, "gen_ai.prompt") ??
      oiMessages(a, "llm.input_messages") ??
      json(a["ai.prompt.messages"]) ??
      ev.input ??
      json(first(a, "ai.prompt", "input.value", "traceloop.entity.input"));
    const system = json(a["gen_ai.system_instructions"]);
    if (type === "llm" && messages !== undefined) {
      // Shape it like an Anthropic request so the inspector (and replay) can read it.
      input = {
        model: str(first(a, "gen_ai.request.model", "llm.model_name", "ai.model.id")),
        ...(system !== undefined ? { system } : {}),
        messages,
        ...(num(a["gen_ai.request.max_tokens"])
          ? { max_tokens: num(a["gen_ai.request.max_tokens"]) }
          : {}),
        ...(a["gen_ai.request.temperature"] !== undefined
          ? { temperature: a["gen_ai.request.temperature"] }
          : {}),
      };
    } else input = messages;
    output =
      json(a["gen_ai.output.messages"]) ??
      indexed(a, "gen_ai.completion") ??
      oiMessages(a, "llm.output_messages") ??
      vercelOutput(a) ??
      ev.output ??
      json(first(a, "output.value", "traceloop.entity.output"));
  }

  const model = str(
    first(
      a,
      "gen_ai.response.model",
      "gen_ai.request.model",
      "llm.model_name",
      "ai.response.model",
      "ai.model.id",
    ),
  )?.slice(0, 128);
  // Usage only on LLM spans: agent/workflow spans often repeat their children's totals.
  // Claude Platform: the API's SERVER span repeats the usage of the client span above it
  // (SDK anthropic.messages.create or claude_code.llm_request), so only a root one counts.
  const repeated = s.name === "anthropic.messages.create" && isServerSpan(s) && parentId !== null;
  const usage = type === "llm" && !repeated ? readUsage(a, s.name) : undefined;

  const exception = (s.events ?? []).find((e) => e.name === "exception");
  const ex = exception ? attrs(exception.attributes) : {};
  const code = s.status?.code;
  const failed =
    code === 2 ||
    code === "STATUS_CODE_ERROR" ||
    exception !== undefined ||
    a.success === false ||
    a.success === "false";
  const errorMessage = failed
    ? [
        str(first(ex, "exception.type")) ?? str(a["error.type"]),
        str(ex["exception.message"]) ?? str(s.status?.message) ?? str(a.error),
      ]
        .filter(Boolean)
        .join(": ")
        .slice(0, 4096) || "error"
    : undefined;

  const attributes: Record<string, string> = {};
  const service = str(resource["service.name"]);
  if (service) attributes["service.name"] = service.slice(0, 256);
  let n = 0;
  for (const [k, v] of Object.entries(a)) {
    if (CONSUMED.test(k) || v === undefined || n >= 64) continue;
    attributes[k.slice(0, 128)] = (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 1024);
    n++;
  }

  const name =
    (type === "tool"
      ? (str(first(a, "gen_ai.tool.name", "tool.name", "ai.toolCall.name", "tool_name")) ?? s.name)
      : (str(a["traceloop.entity.name"]) ?? s.name)
    )?.slice(0, 256) || "span";
  const end = nanosToIso(s.endTimeUnixNano);
  const events: IngestEvent[] = [
    {
      type: "span-start",
      span: {
        id,
        traceId,
        parentId,
        name,
        type,
        startTime: start,
        input,
        model,
        provider: provider(a)?.slice(0, 64),
        userId: (
          (cc ? (str(first(a, "user.email")) ?? str(resource["user.email"])) : undefined) ??
          str(
            first(
              a,
              "user.id",
              "enduser.id",
              "ai.telemetry.metadata.userId",
              "traceloop.association.properties.user_id",
            ),
          )
        )?.slice(0, 256),
        sessionId: str(
          first(
            a,
            "session.id",
            "anthropic.session.id",
            "gen_ai.conversation.id",
            "ai.telemetry.metadata.sessionId",
            "traceloop.association.properties.session_id",
          ),
        )?.slice(0, 256),
        tags: cc && parentId === null ? repoTags(a, resource) : [],
        attributes,
      },
    },
  ];
  if (end)
    events.push({
      type: "span-end",
      span: {
        id,
        traceId,
        endTime: end,
        output,
        status: failed ? "error" : "ok",
        errorMessage,
        model,
        usage,
      },
    });
  return events;
}

/**
 * Claude Code: `repo:<owner/name>` from the `vcs.*` attributes
 * (OTEL_METRICS_INCLUDE_REPOSITORY=1) or a `repo` resource attribute.
 */
export function repoTags(a: Attrs, resource: Attrs): string[] {
  const get = (k: string) => str(a[k]) ?? str(resource[k]);
  let repo = get("repo");
  if (!repo) {
    const name = get("vcs.repository.name");
    const owner = get("vcs.owner.name");
    if (name) repo = owner ? `${owner}/${name}` : name;
  }
  if (!repo) {
    const m = /[/:]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(get("vcs.repository.url.full") ?? "");
    repo = m?.[1];
  }
  return repo ? [`repo:${repo.slice(0, 200)}`] : [];
}

/** All spans in a request → validated events, plus how many spans were rejected. */
export function mapOtlp(req: ExportTraceServiceRequest): {
  events: IngestEvent[];
  rejected: number;
} {
  const events: IngestEvent[] = [];
  let rejected = 0;
  for (const rs of req.resourceSpans ?? []) {
    const resource = attrs(rs.resource?.attributes);
    for (const ss of rs.scopeSpans ?? [])
      for (const s of ss.spans ?? []) {
        let mapped: IngestEvent[];
        try {
          mapped = toEvents(s, resource);
        } catch {
          mapped = [];
        }
        const valid = mapped.map((e) => IngestEvent.safeParse(e));
        if (mapped.length === 0 || valid.some((v) => !v.success)) {
          rejected++;
          continue;
        }
        for (const v of valid) if (v.success) events.push(v.data);
      }
  }
  return { events, rejected };
}
