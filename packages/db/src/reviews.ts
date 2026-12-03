import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { reviewItems } from "./schema.ts";

export type ReviewItem = typeof reviewItems.$inferSelect;
export type Verdict = "good" | "bad";

/** Adds runs to the queue; runs already in it (pending or reviewed) are left alone. */
export async function enqueueReviews(
  db: Db,
  projectId: string,
  runs: { traceId: string; reason: string }[],
): Promise<number> {
  if (runs.length === 0) return 0;
  // 1 ms apart so a batch keeps its order in the queue.
  const t = Date.now();
  const rows = await db
    .insert(reviewItems)
    .values(
      runs.map((r, i) => ({
        projectId,
        traceId: r.traceId,
        reason: r.reason.slice(0, 40),
        queuedAt: new Date(t + i),
      })),
    )
    .onConflictDoNothing()
    .returning({ id: reviewItems.id });
  return rows.length;
}

/** The oldest pending item (queue order). */
export async function nextReview(db: Db, projectId: string): Promise<ReviewItem | null> {
  const [row] = await db
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.status, "pending")))
    .orderBy(asc(reviewItems.queuedAt), asc(reviewItems.id))
    .limit(1);
  return row ?? null;
}

export async function getReview(db: Db, projectId: string, id: string) {
  const [row] = await db
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.id, id)));
  return row ?? null;
}

export async function reviewCounts(db: Db, projectId: string) {
  const rows = await db
    .select({ status: reviewItems.status, verdict: reviewItems.verdict, n: count() })
    .from(reviewItems)
    .where(eq(reviewItems.projectId, projectId))
    .groupBy(reviewItems.status, reviewItems.verdict);
  const c = { pending: 0, good: 0, bad: 0 };
  for (const r of rows) {
    if (r.status === "pending") c.pending += r.n;
    else if (r.verdict === "good") c.good += r.n;
    else if (r.verdict === "bad") c.bad += r.n;
  }
  return c;
}

/** Records a verdict. Returns false if the item isn't in this project. */
export async function submitReview(
  db: Db,
  projectId: string,
  id: string,
  o: { verdict: Verdict; note?: string; reviewer: string },
): Promise<boolean> {
  const rows = await db
    .update(reviewItems)
    .set({
      status: "done",
      verdict: o.verdict,
      note: o.note?.trim().slice(0, 4000) || null,
      reviewedBy: o.reviewer,
      reviewedAt: new Date(),
    })
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.id, id)))
    .returning({ id: reviewItems.id });
  return rows.length > 0;
}

/** Moves a pending item to the back of the queue. */
export async function skipReview(db: Db, projectId: string, id: string): Promise<boolean> {
  const rows = await db
    .update(reviewItems)
    .set({ queuedAt: sql`now()` })
    .where(
      and(
        eq(reviewItems.projectId, projectId),
        eq(reviewItems.id, id),
        eq(reviewItems.status, "pending"),
      ),
    )
    .returning({ id: reviewItems.id });
  return rows.length > 0;
}

/** Most recently reviewed items. */
export function recentReviews(db: Db, projectId: string, limit = 20) {
  return db
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.status, "done")))
    .orderBy(desc(reviewItems.reviewedAt))
    .limit(limit);
}

/** The verdict on one run, if it was reviewed (trace page). */
export async function reviewForTrace(db: Db, projectId: string, traceId: string) {
  const [row] = await db
    .select()
    .from(reviewItems)
    .where(and(eq(reviewItems.projectId, projectId), eq(reviewItems.traceId, traceId)));
  return row ?? null;
}

/** Runs whose online score was below `max` since `since` (worst first). */
export async function lowScoreTraceIds(
  db: Db,
  projectId: string,
  o: { max: number; since: Date; limit: number },
): Promise<string[]> {
  const rows = await db.execute<{ trace_id: string }>(sql`
    select trace_id from online_scores
    where project_id = ${projectId} and created_at >= ${o.since.toISOString()}::timestamptz and score < ${o.max}
    group by trace_id order by min(score), max(created_at) desc limit ${o.limit}
  `);
  return [...rows].map((r) => r.trace_id);
}

/**
 * How often each online-scoring rule agrees with human verdicts on the same runs.
 * A judge "passes" a run at score ≥ 0.5; agreement = pass on good, fail on bad.
 */
export async function judgeAgreement(
  db: Db,
  projectId: string,
): Promise<{ rule: string; reviewed: number; agree: number }[]> {
  const rows = await db.execute<{ rule: string; reviewed: number; agree: number }>(sql`
    select r.name as rule, count(*)::int as reviewed,
      count(*) filter (where (s.score >= 0.5) = (ri.verdict = 'good'))::int as agree
    from review_items ri
    join online_scores s on s.project_id = ri.project_id and s.trace_id = ri.trace_id
    join score_rules r on r.id = s.rule_id
    where ri.project_id = ${projectId} and ri.status = 'done'
    group by r.name order by count(*) desc
  `);
  return [...rows].map((r) => ({
    rule: r.rule,
    reviewed: Number(r.reviewed),
    agree: Number(r.agree),
  }));
}
