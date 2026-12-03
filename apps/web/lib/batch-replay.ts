/** Batch replay verdicts: how each replayed run compares with its original. Pure; tested. */

export type Verdict = "pending" | "fixed" | "broke" | "changed" | "same" | "diverged" | "error";

export const VERDICTS: Record<Exclude<Verdict, "pending">, { label: string; explain: string }> = {
  fixed: { label: "Fixed", explain: "The original run failed; the replay completed." },
  broke: {
    label: "Broke",
    explain: "The original run was OK; the replay failed or hit the turn limit.",
  },
  changed: { label: "Changed", explain: "Both completed, with a different final answer. Read it." },
  same: { label: "Same", explain: "Both completed with the same final answer." },
  diverged: {
    label: "Diverged",
    explain:
      "The replay called a tool the original didn't, so there's no recorded result to continue with.",
  },
  error: {
    label: "Couldn't run",
    explain: "The replay couldn't start (key, request or API error).",
  },
};

export interface ReplayOutcomeLike {
  status?: string;
  reason?: string;
  output?: string;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function verdictOf(o: {
  /** null while the replay is still running. */
  outcome: ReplayOutcomeLike | null;
  originalFailed: boolean;
  /** The original run's final model answer. */
  originalFinal: string;
}): { verdict: Verdict; detail: string | null } {
  const out = o.outcome;
  if (!out) return { verdict: "pending", detail: null };
  switch (out.status) {
    case "completed":
      if (o.originalFailed) return { verdict: "fixed", detail: null };
      return norm(out.output ?? "") === norm(o.originalFinal)
        ? { verdict: "same", detail: null }
        : { verdict: "changed", detail: null };
    case "diverged":
      return { verdict: "diverged", detail: out.reason ?? null };
    case "max_turns":
      return o.originalFailed
        ? { verdict: "error", detail: out.reason ?? "Hit the turn limit." }
        : { verdict: "broke", detail: out.reason ?? "Hit the turn limit." };
    default:
      return { verdict: "error", detail: out.reason ?? null };
  }
}

/** Counts per verdict, in display order. */
export function tally(verdicts: Verdict[]) {
  const order: Verdict[] = ["fixed", "broke", "changed", "same", "diverged", "error", "pending"];
  return order
    .map((v) => ({ verdict: v, count: verdicts.filter((x) => x === v).length }))
    .filter((t) => t.count > 0);
}
