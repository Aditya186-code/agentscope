/**
 * Agent Issues: deterministic failure detectors over one trace's spans.
 * Pure (no I/O). Each detection has a fingerprint; detections with the same
 * fingerprint in a project are one issue, like Sentry groups errors.
 */

export type IssueKind =
  | "error"
  | "swallowed_tool_error"
  | "tool_loop"
  | "runaway"
  | "truncated"
  | "unknown_tool"
  | "stuck"
  | "expensive";

export const ISSUE_KINDS: Record<IssueKind, { label: string; explain: string }> = {
  error: {
    label: "Error",
    explain: "The run failed. Grouped by the step that failed first and its error message.",
  },
  swallowed_tool_error: {
    label: "Swallowed tool error",
    explain:
      "A tool call failed but the run still finished as OK, so the agent probably answered without the data it needed.",
  },
  tool_loop: {
    label: "Tool loop",
    explain:
      "The agent called the same tool with the same arguments 3+ times in one run. It's usually stuck repeating itself.",
  },
  runaway: {
    label: "Runaway run",
    explain: "25+ LLM calls in one run. Look for a missing stop condition or a step limit.",
  },
  truncated: {
    label: "Truncated response",
    explain:
      "The model hit max_tokens and the answer was cut off. Raise max_tokens or ask for shorter output.",
  },
  unknown_tool: {
    label: "Unknown tool",
    explain: "The model asked for a tool that wasn't in the request's tool list.",
  },
  stuck: {
    label: "Stuck run",
    explain: "The run started 10+ minutes ago and never finished.",
  },
  expensive: {
    label: "Expensive run",
    explain: "One run cost more than the project's budget per run.",
  },
};

export interface DetectSpan {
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
  costUsd: string | number | null;
}

export interface Detection {
  kind: IssueKind;
  fingerprint: string;
  title: string;
  agent: string;
  /** The step most to blame (linked from the issue). */
  spanId: string;
  culprit: string | null;
}

export interface DetectOptions {
  now?: Date;
  /** Per-run cost that counts as expensive (USD). Default 1. */
  maxCostUsd?: number;
  loopRepeats?: number;
  maxLlmCalls?: number;
  stuckAfterMs?: number;
}

/** Same message, different ids/numbers → same group. */
export function normalizeMessage(msg: string): string {
  return msg
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[0-9a-f]{16,}\b/gi, "<hex>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/(["'`]).{1,80}?\1/g, "$1…$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function stable(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  return `{${Object.keys(v as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}

const asObj = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** Whether the trace looks finished (root ended), and the root itself. */
export function rootOf(spans: DetectSpan[]): DetectSpan | undefined {
  const ids = new Set(spans.map((s) => s.id));
  return spans.find((s) => !s.parentId || !ids.has(s.parentId));
}

export function detectIssues(spans: DetectSpan[], opts: DetectOptions = {}): Detection[] {
  const root = rootOf(spans);
  if (!root) return [];
  const agent = (root.name ?? "unnamed").slice(0, 200);
  const out: Detection[] = [];
  const add = (d: Omit<Detection, "agent" | "fingerprint">, key: string) =>
    out.push({ ...d, agent, fingerprint: `${d.kind}|${agent}|${key}`.slice(0, 500) });

  const now = opts.now ?? new Date();
  if (!root.endTime) {
    const age = root.startTime ? now.getTime() - root.startTime.getTime() : 0;
    if (age >= (opts.stuckAfterMs ?? 10 * 60_000))
      add({ kind: "stuck", title: `${agent} never finished`, spanId: root.id, culprit: null }, "");
    return out; // the other detectors need a finished run
  }

  const children = new Map<string, DetectSpan[]>();
  for (const s of spans)
    if (s.parentId) children.set(s.parentId, [...(children.get(s.parentId) ?? []), s]);
  const failed = spans.filter((s) => s.status === "error");
  const byTime = (a: DetectSpan, b: DetectSpan) =>
    (a.startTime?.getTime() ?? 0) - (b.startTime?.getTime() ?? 0);

  // 1. Failed run: blame the earliest failed span with no failed children.
  if (root.status === "error") {
    const leaves = failed
      .filter((s) => !(children.get(s.id) ?? []).some((c) => c.status === "error"))
      .sort(byTime);
    const culprit = leaves[0] ?? root;
    const msg = normalizeMessage(culprit.errorMessage ?? root.errorMessage ?? "error");
    add(
      {
        kind: "error",
        title: `${culprit.name ?? "step"}: ${(culprit.errorMessage ?? root.errorMessage ?? "error").slice(0, 160)}`,
        spanId: culprit.id,
        culprit: culprit.name,
      },
      `${culprit.name}|${msg}`,
    );
  } else {
    // 2. Tool failed but the run reported success.
    const seen = new Set<string>();
    for (const s of failed.filter((x) => x.type === "tool").sort(byTime)) {
      const name = s.name ?? "tool";
      if (seen.has(name)) continue;
      seen.add(name);
      add(
        {
          kind: "swallowed_tool_error",
          title: `${name} failed but ${agent} carried on`,
          spanId: s.id,
          culprit: name,
        },
        name,
      );
    }
  }

  // 3. Same tool + same arguments, repeated.
  const calls = new Map<string, DetectSpan[]>();
  for (const s of spans)
    if (s.type === "tool") {
      const k = `${s.name}\u0000${stable(s.input)}`;
      calls.set(k, [...(calls.get(k) ?? []), s]);
    }
  const repeats = opts.loopRepeats ?? 3;
  const looped = new Set<string>();
  for (const list of calls.values()) {
    const name = list[0]?.name ?? "tool";
    if (list.length < repeats || looped.has(name)) continue;
    looped.add(name);
    // Point at the first repeat that crossed the line.
    const at = list.sort(byTime)[repeats - 1] as DetectSpan;
    add(
      {
        kind: "tool_loop",
        title: `${name} called ${list.length}× with the same arguments`,
        spanId: at.id,
        culprit: name,
      },
      name,
    );
  }

  // 4. Too many LLM calls.
  const llm = spans.filter((s) => s.type === "llm").sort(byTime);
  const maxLlm = opts.maxLlmCalls ?? 25;
  if (llm.length >= maxLlm)
    add(
      {
        kind: "runaway",
        title: `${llm.length} LLM calls in one ${agent} run`,
        spanId: (llm[maxLlm - 1] ?? root).id,
        culprit: null,
      },
      "",
    );

  // 5 + 6. Per LLM call: cut off at max_tokens; asked for a tool it doesn't have.
  const truncatedSeen = new Set<string>();
  const unknownSeen = new Set<string>();
  for (const s of llm) {
    const out = asObj(s.output);
    const stop = out?.stop_reason ?? out?.finish_reason;
    const name = s.name ?? "llm";
    if ((stop === "max_tokens" || stop === "length") && !truncatedSeen.has(name)) {
      truncatedSeen.add(name);
      add(
        {
          kind: "truncated",
          title: `${name} response cut off at max_tokens`,
          spanId: s.id,
          culprit: name,
        },
        name,
      );
    }
    const tools = asObj(s.input)?.tools;
    if (!Array.isArray(tools) || tools.length === 0 || !Array.isArray(out?.content)) continue;
    const known = new Set(tools.map((t) => asObj(t)?.name).filter(Boolean));
    for (const block of out.content as unknown[]) {
      const b = asObj(block);
      const tool = typeof b?.name === "string" ? b.name : undefined;
      if (b?.type !== "tool_use" || !tool || known.has(tool) || unknownSeen.has(tool)) continue;
      unknownSeen.add(tool);
      add(
        {
          kind: "unknown_tool",
          title: `Model called unknown tool "${tool.slice(0, 80)}"`,
          spanId: s.id,
          culprit: tool,
        },
        tool,
      );
    }
  }

  // 7. Cost per run.
  const cost = spans.reduce((n, s) => n + (Number(s.costUsd) || 0), 0);
  const maxCost = opts.maxCostUsd ?? 1;
  if (maxCost > 0 && cost >= maxCost)
    add(
      {
        kind: "expensive",
        title: `${agent} run cost $${cost.toFixed(2)} (budget $${maxCost.toFixed(2)})`,
        spanId: root.id,
        culprit: null,
      },
      "",
    );

  return out;
}
