/** Builds the side-by-side view of an original trace and its replay (pure; tested). */

export interface CompareSpan {
  id: string;
  parentId: string | null;
  name: string | null;
  type: string | null;
  status: string | null;
  startTime: Date | null;
  endTime: Date | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: string | number | null;
  input: unknown;
  output: unknown;
  attributes: Record<string, string> | null;
}

export interface CompareStep {
  id: string;
  type: "llm" | "tool";
  name: string;
  model: string | null;
  /** LLM: its text, then "→ tool(args)" per tool call. Tool: its result. */
  text: string;
  tokens: number;
  costUsd: number;
  durationMs: number | null;
  error: boolean;
  /** Replay tool steps: "recorded result" | "not in original run". */
  note: string | null;
}

export interface CompareSide {
  steps: CompareStep[];
  tokens: number;
  costUsd: number;
  durationMs: number | null;
  final: string;
}

export interface Comparison {
  /** Original steps before the replayed one (identical in both runs, not shown). */
  sharedSteps: number;
  original: CompareSide;
  replay: CompareSide;
  status: "running" | "completed" | "diverged" | "max_turns" | "error";
  reason: string | null;
}

const MAX_TEXT = 2000;
const cut = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);
const str = (v: unknown): string =>
  v == null ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 1);
const ms = (s: CompareSpan) =>
  s.startTime && s.endTime ? s.endTime.getTime() - s.startTime.getTime() : null;

/** Text of an Anthropic response (`{content: [...]}`), tool calls as "→ name(args)". */
export function responseText(output: unknown): string {
  const content = (output as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) return str(output);
  return content
    .map((b) => {
      if (b?.type === "text") return String(b.text ?? "");
      if (b?.type === "tool_use") return `→ ${b.name}(${JSON.stringify(b.input ?? {})})`;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function toStep(s: CompareSpan): CompareStep {
  const llm = s.type === "llm";
  return {
    id: s.id,
    type: llm ? "llm" : "tool",
    name: s.name ?? (llm ? "llm" : "tool"),
    model: s.model,
    text: cut(llm ? responseText(s.output) : str(s.output)),
    tokens: (s.promptTokens ?? 0) + (s.completionTokens ?? 0),
    costUsd: Number(s.costUsd ?? 0),
    durationMs: ms(s),
    error: s.status === "error",
    note: s.attributes?.replay ?? null,
  };
}

function side(steps: CompareStep[], final: string): CompareSide {
  const starts = steps.length;
  let durationMs: number | null = null;
  for (const st of steps) if (st.durationMs != null) durationMs = (durationMs ?? 0) + st.durationMs;
  return {
    steps,
    tokens: steps.reduce((n, s) => n + s.tokens, 0),
    costUsd: steps.reduce((n, s) => n + s.costUsd, 0),
    durationMs: starts ? durationMs : null,
    final,
  };
}

/** llm/tool spans in start order, wherever they sit in the tree. */
function stepsOf(spans: CompareSpan[]): CompareSpan[] {
  return spans
    .filter((s) => s.parentId !== null && (s.type === "llm" || s.type === "tool"))
    .sort((a, b) => (a.startTime?.getTime() ?? 0) - (b.startTime?.getTime() ?? 0));
}

export function compareTraces(original: CompareSpan[], replay: CompareSpan[]): Comparison {
  const replayRoot = replay.find((s) => s.parentId === null);
  const from = replayRoot?.attributes?.replayFrom;
  const origSteps = stepsOf(original);
  const at = Math.max(
    0,
    origSteps.findIndex((s) => s.id === from),
  );
  const origRoot = original.find((s) => s.parentId === null);
  const outcome = (replayRoot?.output ?? null) as {
    status?: Comparison["status"];
    reason?: string;
    output?: string;
  } | null;
  const running = !replayRoot?.endTime;

  return {
    sharedSteps: at,
    original: side(origSteps.slice(at).map(toStep), cut(str(origRoot?.output))),
    replay: side(stepsOf(replay).map(toStep), cut(outcome?.output ?? "")),
    status: running ? "running" : (outcome?.status ?? "error"),
    reason: running ? null : (outcome?.reason ?? null),
  };
}
