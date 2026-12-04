/**
 * "Why did this fail?": turns one trace into a compact transcript for Claude and
 * parses its forced `report_cause` tool call. Pure; the worker does the API call.
 */

export interface ExplainSpan {
  id: string;
  parentId: string | null;
  name: string | null;
  type: string | null;
  status: string | null;
  errorMessage: string | null;
  startTime: Date | null;
  endTime: Date | null;
  input: unknown;
  output: unknown;
  model: string | null;
}

export type FixKind = "system_prompt" | "model" | "max_tokens" | "tool_or_code" | "data";

export interface Explanation {
  /** One sentence. */
  summary: string;
  culpritSpanId: string;
  cause: string;
  confidence: "low" | "medium" | "high";
  fix: {
    kind: FixKind;
    description: string;
    /** LLM span to replay from with the edits below. */
    replaySpanId?: string;
    system?: string;
    model?: string;
    maxTokens?: number;
  };
}

export const EXPLAIN_MODEL = "claude-opus-5-5";
const MAX_FIELD = 1_500;
const MAX_SYSTEM = 6_000;
const MAX_TOTAL = 80_000;

function clip(v: unknown, max = MAX_FIELD): string {
  if (v === undefined || v === null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > max ? `${s.slice(0, max)}… [truncated ${s.length - max} chars]` : s;
}

function systemText(system: unknown): string {
  if (typeof system === "string") return system;
  if (Array.isArray(system))
    return system
      .map((b) => (b && typeof b === "object" && "text" in b ? String(b.text) : ""))
      .join("\n\n");
  return "";
}

const obj = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Tree-ordered, indented, size-capped text of the run. */
export function traceTranscript(spans: ExplainSpan[]): string {
  const ids = new Set(spans.map((s) => s.id));
  const kids = new Map<string, ExplainSpan[]>();
  const roots: ExplainSpan[] = [];
  const byStart = (a: ExplainSpan, b: ExplainSpan) =>
    (a.startTime?.getTime() ?? 0) - (b.startTime?.getTime() ?? 0);
  for (const s of [...spans].sort(byStart)) {
    if (s.parentId && ids.has(s.parentId))
      kids.set(s.parentId, [...(kids.get(s.parentId) ?? []), s]);
    else roots.push(s);
  }
  const lines: string[] = [];
  let size = 0;
  const walk = (s: ExplainSpan, depth: number) => {
    const pad = "  ".repeat(depth);
    const ms =
      s.startTime && s.endTime ? `${s.endTime.getTime() - s.startTime.getTime()} ms` : "unfinished";
    const head = `${pad}[span ${s.id}] ${s.type ?? "custom"} "${s.name ?? ""}" ${s.status ?? "?"} ${ms}${s.model ? ` model=${s.model}` : ""}`;
    const body: string[] = [];
    if (s.errorMessage) body.push(`error: ${clip(s.errorMessage, 600)}`);
    if (s.type === "llm") {
      const req = obj(s.input);
      const sys = systemText(req?.system);
      if (sys) body.push(`system prompt: ${clip(sys, MAX_SYSTEM)}`);
      if (req?.max_tokens) body.push(`max_tokens: ${req.max_tokens}`);
      if (Array.isArray(req?.tools))
        body.push(
          `tools: ${req.tools
            .map((t) => obj(t)?.name)
            .filter(Boolean)
            .join(", ")}`,
        );
      const msgs = Array.isArray(req?.messages) ? req.messages : [];
      if (msgs.length) body.push(`last message: ${clip(msgs[msgs.length - 1])}`);
      body.push(`response: ${clip(s.output)}`);
    } else {
      if (s.input !== null && s.input !== undefined) body.push(`input: ${clip(s.input)}`);
      if (s.output !== null && s.output !== undefined) body.push(`output: ${clip(s.output)}`);
    }
    const block = [head, ...body.map((b) => `${pad}  ${b}`)].join("\n");
    if (size + block.length > MAX_TOTAL) {
      if (!lines.at(-1)?.startsWith("…")) lines.push("… (more spans omitted)");
      return;
    }
    size += block.length;
    lines.push(block);
    for (const k of kids.get(s.id) ?? []) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return lines.join("\n");
}

const REPORT_TOOL = {
  name: "report_cause",
  description: "Report why this agent run went wrong and the most likely fix.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "One sentence: what went wrong." },
      culprit_span_id: {
        type: "string",
        description: "The span id where it first went wrong (the root cause, not the symptom).",
      },
      cause: {
        type: "string",
        description: "Why it happened, in plain words, at most 120 words. Cite span ids.",
      },
      confidence: { type: "string", enum: ["low", "medium", "high"] },
      fix: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: ["system_prompt", "model", "max_tokens", "tool_or_code", "data"],
          },
          description: { type: "string", description: "The concrete change, at most 80 words." },
          replay_span_id: {
            type: "string",
            description:
              "For system_prompt/model/max_tokens fixes: the llm span to re-run with the change.",
          },
          new_system_prompt: {
            type: "string",
            description:
              "For system_prompt fixes: the COMPLETE revised system prompt of replay_span_id. Only if that prompt was shown untruncated.",
          },
          model: { type: "string" },
          max_tokens: { type: "integer" },
        },
        required: ["kind", "description"],
      },
    },
    required: ["summary", "culprit_span_id", "cause", "confidence", "fix"],
  },
} as const;

/**
 * Messages API params. The prompt asks for `report_cause`; tool_choice stays "auto" because
 * newer models reject forced tool choice ("tool"/"any"). parseExplanation checks the call.
 */
export function explainRequest(spans: ExplainSpan[], model = EXPLAIN_MODEL) {
  return {
    model,
    max_tokens: 8_000,
    system:
      "You debug AI agents. You get one recorded run as an indented span tree (agent, llm, tool spans with inputs, outputs and errors). Find the root cause: the earliest step where the run went wrong, not where the error surfaced. Prefer fixes that can be tested by replaying an LLM step with a changed system prompt, model or max_tokens; otherwise describe the code/tool/data change. Be specific and brief.",
    messages: [
      {
        role: "user" as const,
        content: `Here is the run:\n\n${traceTranscript(spans)}\n\nCall report_cause.`,
      },
    ],
    tools: [REPORT_TOOL],
    tool_choice: { type: "auto" as const },
  };
}

const FIX_KINDS: FixKind[] = ["system_prompt", "model", "max_tokens", "tool_or_code", "data"];

/** Validates the tool call against the trace; ids Claude made up are dropped. */
export function parseExplanation(content: unknown, spans: ExplainSpan[]): Explanation {
  const blocks = Array.isArray(content) ? content : [];
  const call = blocks.map(obj).find((b) => b?.type === "tool_use" && b.name === REPORT_TOOL.name);
  const input = obj(call?.input);
  if (!input) throw new Error("Claude didn't return an explanation");
  const byId = new Map(spans.map((s) => [s.id, s]));
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const culprit = str(input.culprit_span_id, 200);
  const root = spans.find((s) => !s.parentId || !byId.has(s.parentId));
  const fixIn = obj(input.fix) ?? {};
  const kind = FIX_KINDS.includes(fixIn.kind as FixKind) ? (fixIn.kind as FixKind) : "tool_or_code";
  const replay = str(fixIn.replay_span_id, 200);
  const replaySpan = byId.get(replay);
  const fix: Explanation["fix"] = { kind, description: str(fixIn.description, 1_000) };
  if (replaySpan?.type === "llm") {
    fix.replaySpanId = replay;
    const system = str(fixIn.new_system_prompt, 50_000);
    if (kind === "system_prompt" && system) fix.system = system;
    const model = str(fixIn.model, 100);
    if (model && /^claude-[\w.-]+$/.test(model)) fix.model = model;
    const max = Number(fixIn.max_tokens);
    if (Number.isInteger(max) && max > 0 && max <= 200_000) fix.maxTokens = max;
    if (!fix.system && !fix.model && !fix.maxTokens) delete fix.replaySpanId;
  }
  return {
    summary: str(input.summary, 300) || "Explanation",
    culpritSpanId: byId.has(culprit) ? culprit : (root?.id ?? culprit),
    cause: str(input.cause, 2_000),
    confidence: (["low", "medium", "high"] as const).includes(input.confidence as "low")
      ? (input.confidence as Explanation["confidence"])
      : "low",
    fix,
  };
}
