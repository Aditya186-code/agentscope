import "server-only";
import { lowScoreTraceIds, negativeFeedbackTraceIds } from "@agentscope/db";
import { db, store } from "./server";

export const REVIEW_SOURCES = {
  failed: "Failed runs (last 24 h)",
  low: "Low online scores, under 50% (last 7 days)",
  thumbs_down: "Thumbs down from users (last 7 days)",
  sample: "Random sample (last 24 h)",
} as const;
export type ReviewSource = keyof typeof REVIEW_SOURCES;

const HOUR = 3_600_000;

/** Trace ids to queue for review from one source (newest / worst first). */
export async function pickForReview(
  projectId: string,
  source: ReviewSource,
  n: number,
): Promise<string[]> {
  const limit = Math.min(Math.max(Math.round(n) || 1, 1), 100);
  const week = source === "low" || source === "thumbs_down";
  const since = new Date(Date.now() - (week ? 7 * 24 : 24) * HOUR);
  if (source === "low") return lowScoreTraceIds(db, projectId, { max: 0.5, since, limit });
  if (source === "thumbs_down") return negativeFeedbackTraceIds(db, projectId, since, limit);
  const page = await store.listTraces(projectId, {
    limit: source === "sample" ? 500 : limit,
    filters: { since, ...(source === "failed" ? { status: "error" as const } : {}) },
  });
  const ids = page.traces.map((t) => t.traceId);
  if (source === "failed") return ids;
  // Fisher–Yates on a copy, then take the first `limit`.
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
  }
  return ids.slice(0, limit);
}

/**
 * The run's root span with its input/output (what a reviewer judges). When the root
 * recorded no output (common with OTel and hand-rolled agents), `answer` is the output
 * of the last step that has one, so reviewers don't see "(no output)" for a run that
 * answered.
 */
export async function rootRun(projectId: string, traceId: string) {
  const spans = await store.getTraceSpans(projectId, traceId);
  const root = spans.find((s) => !s.parentId) ?? spans[0];
  if (!root) return null;
  const full = await store.getSpan(projectId, traceId, root.id);
  if (!full) return null;
  let answer: unknown = full.output;
  if (answer == null || answer === "") {
    // Newest-ending LLM steps first, then any other step.
    const order = spans
      .filter((s) => s.id !== root.id && s.status !== "error")
      .sort(
        (a, b) =>
          Number(b.type === "llm") - Number(a.type === "llm") ||
          (b.endTime?.getTime() ?? 0) - (a.endTime?.getTime() ?? 0),
      )
      .slice(0, 3);
    const rows = await store.getSpans(
      projectId,
      order.map((s) => ({ traceId, spanId: s.id })),
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    answer = order.map((s) => byId.get(s.id)?.output).find((o) => o != null && o !== "") ?? null;
  }
  return { root: full, answer, spanCount: spans.length };
}
