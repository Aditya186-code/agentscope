import { IngestEvent, type SpanType } from "@agentscope/schema";
import type { AnyValue, ExportTraceServiceRequest, KeyValue, OtlpSpan } from "./types.ts";

/**
 * Maps OTLP spans to AgentScope span events, reading the OpenTelemetry GenAI
 * semantic conventions (still "Development" status, so several generations of
 * attribute names are accepted: gen_ai.input.messages, gen_ai.prompt.N.*,
 * gen_ai.usage.prompt_tokens, …). Unknown attributes are kept as span attributes.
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

function spanType(a: Attrs, isRoot: boolean): SpanType {
  const op = str(first(a, "gen_ai.operation.name", "llm.request.type"));
  if (op && LLM_OPS.has(op)) return "llm";
  if (op === "execute_tool") return "tool";
  if (op && AGENT_OPS.has(op)) return "agent";
  if (op === "embeddings" || a["db.system"] || a["retrieval.documents"]) return "retrieval";
  if (first(a, "gen_ai.request.model", "gen_ai.response.model")) return "llm";
  if (first(a, "gen_ai.tool.name", "mcp.method.name")) return "tool";
  return isRoot ? "agent" : "custom";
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

const CONSUMED =
  /^(gen_ai\.(prompt|completion)\.\d+\.|gen_ai\.(input|output)\.messages$|gen_ai\.system_instructions$|gen_ai\.tool\.call\.(arguments|result)$|gen_ai\.usage\.|gen_ai\.request\.model$|gen_ai\.response\.model$|gen_ai\.(system|provider\.name)$|(user|enduser|session)\.id$|gen_ai\.conversation\.id$|input\.value$|output\.value$)/;

function toEvents(s: OtlpSpan, resource: Attrs): IngestEvent[] {
  const a = attrs(s.attributes);
  const id = s.spanId;
  const traceId = s.traceId;
  const start = nanosToIso(s.startTimeUnixNano);
  if (!id || !traceId || !start || /^0+$/.test(id) || /^0+$/.test(traceId)) return [];
  const parentId = s.parentSpanId && !/^0+$/.test(s.parentSpanId) ? s.parentSpanId : null;
  const type = spanType(a, parentId === null);
  const ev = eventMessages(s);

  let input: unknown;
  let output: unknown;
  if (type === "tool") {
    input = json(first(a, "gen_ai.tool.call.arguments", "input.value"));
    output = json(first(a, "gen_ai.tool.call.result", "output.value"));
  } else {
    const messages =
      json(a["gen_ai.input.messages"]) ??
      indexed(a, "gen_ai.prompt") ??
      ev.input ??
      json(a["input.value"]);
    const system = json(a["gen_ai.system_instructions"]);
    if (type === "llm" && messages !== undefined) {
      // Shape it like an Anthropic request so the inspector (and replay) can read it.
      input = {
        model: str(a["gen_ai.request.model"]),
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
      ev.output ??
      json(a["output.value"]);
  }

  const model = str(first(a, "gen_ai.response.model", "gen_ai.request.model"))?.slice(0, 128);
  const prompt = num(first(a, "gen_ai.usage.input_tokens", "gen_ai.usage.prompt_tokens"));
  const completion = num(first(a, "gen_ai.usage.output_tokens", "gen_ai.usage.completion_tokens"));
  const cacheRead = num(
    first(a, "gen_ai.usage.cache_read.input_tokens", "gen_ai.usage.cache_read_input_tokens"),
  );
  const cacheWrite = num(
    first(
      a,
      "gen_ai.usage.cache_creation.input_tokens",
      "gen_ai.usage.cache_creation_input_tokens",
    ),
  );
  const usage =
    prompt !== undefined || completion !== undefined
      ? {
          promptTokens: prompt ?? 0,
          completionTokens: completion ?? 0,
          cacheReadTokens: cacheRead ?? 0,
          cacheWriteTokens: cacheWrite ?? 0,
        }
      : undefined;

  const exception = (s.events ?? []).find((e) => e.name === "exception");
  const ex = exception ? attrs(exception.attributes) : {};
  const code = s.status?.code;
  const failed = code === 2 || code === "STATUS_CODE_ERROR" || exception !== undefined;
  const errorMessage = failed
    ? [str(ex["exception.type"]), str(ex["exception.message"]) ?? str(s.status?.message)]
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
    (type === "tool" ? (str(a["gen_ai.tool.name"]) ?? s.name) : s.name)?.slice(0, 256) || "span";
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
        provider: str(first(a, "gen_ai.provider.name", "gen_ai.system"))?.slice(0, 64),
        userId: str(first(a, "user.id", "enduser.id"))?.slice(0, 256),
        sessionId: str(first(a, "session.id", "gen_ai.conversation.id"))?.slice(0, 256),
        tags: [],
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
