import { JUDGE_SYSTEM, judgePrompt, parseJudgeReply } from "./scorers.ts";

/** A model call for online scoring; the caller prices it (it knows the provider + prices). */
export type PricedJudge = (req: {
  model: string;
  system: string;
  prompt: string;
}) => Promise<{ text: string; costUsd: number }>;

export interface OnlineRule {
  id: string;
  agent: string | null;
  sampleRate: number;
  rubric: string;
  model: string;
  escalate: boolean;
  monthlyBudgetUsd: number;
}

export interface FinishedRun {
  traceId: string;
  /** Root span name. */
  name: string;
  status: "ok" | "error";
  input: unknown;
  output: unknown;
}

export interface OnlineResult {
  score: number;
  reason: string | null;
  /** "rule" when decided without an LLM, else the model that gave the final score. */
  judgedBy: string;
  costUsd: number;
}

/** FNV-1a → [0, 1). The same run always gets the same answer, on every worker replica. */
export function sampleKey(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 2 ** 32;
}

/** Does this rule want this run? (agent match + deterministic sample) */
export function ruleMatches(rule: OnlineRule, run: FinishedRun): boolean {
  if (rule.agent && rule.agent !== run.name) return false;
  return sampleKey(`${rule.id}:${run.traceId}`) < rule.sampleRate;
}

const empty = (v: unknown) =>
  v == null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/**
 * Cheap-first cascade:
 *  1. rules (free): a failed run or an empty answer scores 0;
 *  2. the cheap judge (Haiku-class);
 *  3. only when it's unsure (3/5) and `escalate` is on, the large judge decides.
 * Returns null when the budget left can't cover a call (nothing is recorded or billed).
 */
export async function scoreRun(
  rule: OnlineRule,
  run: FinishedRun,
  o: { judge: PricedJudge; budgetLeftUsd: number; escalateModel: string },
): Promise<OnlineResult | null> {
  if (run.status === "error")
    return { score: 0, reason: "The run failed.", judgedBy: "rule", costUsd: 0 };
  if (empty(run.output))
    return { score: 0, reason: "The run produced no output.", judgedBy: "rule", costUsd: 0 };
  if (o.budgetLeftUsd <= 0) return null;

  const req = { system: JUDGE_SYSTEM, prompt: judgePrompt(rule.rubric, run) };
  const first = await o.judge({ ...req, model: rule.model });
  let verdict = parseJudgeReply(first.text);
  let cost = first.costUsd;
  let judgedBy = rule.model;

  const unsure = verdict.score === 0.5;
  if (unsure && rule.escalate && rule.model !== o.escalateModel && cost < o.budgetLeftUsd) {
    const second = await o.judge({ ...req, model: o.escalateModel });
    cost += second.costUsd;
    verdict = parseJudgeReply(second.text);
    judgedBy = o.escalateModel;
  }
  return { score: verdict.score, reason: verdict.reason ?? null, judgedBy, costUsd: cost };
}
