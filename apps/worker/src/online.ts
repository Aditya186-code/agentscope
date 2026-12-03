import type { DetectSpan } from "@agentscope/db";
import {
  type FinishedRun,
  type OnlineRule,
  type PricedJudge,
  ruleMatches,
  scoreRun,
} from "@agentscope/evals";

export interface OnlineDeps {
  rules: (projectId: string) => Promise<OnlineRule[]>;
  already: (ruleId: string, traceId: string) => Promise<boolean>;
  spend: (ruleId: string) => Promise<number>;
  /** null when the project has no Anthropic key. */
  judge: (projectId: string) => Promise<PricedJudge | null>;
  save: (
    projectId: string,
    s: {
      ruleId: string;
      traceId: string;
      score: number;
      reason: string | null;
      judgedBy: string;
      costUsd: number;
    },
  ) => Promise<void>;
  escalateModel: string;
}

/** Scores one finished run against every matching rule. Never throws. Returns scores saved. */
export async function scoreFinishedRun(
  projectId: string,
  traceId: string,
  root: DetectSpan,
  d: OnlineDeps,
): Promise<number> {
  let saved = 0;
  try {
    const run: FinishedRun = {
      traceId,
      name: root.name ?? "",
      status: root.status === "error" ? "error" : "ok",
      input: root.input,
      output: root.output,
    };
    const rules = (await d.rules(projectId)).filter((r) => ruleMatches(r, run));
    if (rules.length === 0) return 0;
    let judge: PricedJudge | null | undefined;
    for (const rule of rules) {
      try {
        if (await d.already(rule.id, traceId)) continue;
        judge ??= await d.judge(projectId);
        if (!judge && run.status === "ok") continue; // no key: only free rule checks possible
        const budgetLeftUsd = rule.monthlyBudgetUsd - (await d.spend(rule.id));
        const r = await scoreRun(rule, run, {
          judge: judge ?? (async () => ({ text: "", costUsd: 0 })),
          budgetLeftUsd,
          escalateModel: d.escalateModel,
        });
        if (!r) continue;
        await d.save(projectId, { ruleId: rule.id, traceId, ...r });
        saved++;
      } catch (err) {
        console.warn(
          `online score ${rule.id}/${traceId} failed: ${err instanceof Error ? err.message : err}`,
        );
      }
    }
  } catch (err) {
    console.warn(
      `online scoring of ${traceId} failed: ${err instanceof Error ? err.message : err}`,
    );
  }
  return saved;
}
