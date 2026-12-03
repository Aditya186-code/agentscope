import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "./client.ts";
import {
  feedback,
  issues,
  issueTraces,
  onlineScores,
  projects,
  replayBatches,
  replayBatchItems,
  reviewItems,
  traceExplanations,
} from "./schema.ts";
import type { DeleteFilter, SpanStore } from "./span-store.ts";

/** Settings → Privacy choices (days). */
export const RETENTION_CHOICES = [7, 14, 30, 90, 180, 365] as const;

export async function projectRetentionDays(db: Db, projectId: string): Promise<number | null> {
  const [row] = await db
    .select({ days: projects.retentionDays })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row?.days ?? null;
}

export async function setProjectRetention(db: Db, projectId: string, days: number | null) {
  if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 3650))
    throw new Error("retention must be 1–3650 days");
  await db.update(projects).set({ retentionDays: days }).where(eq(projects.id, projectId));
}

/**
 * Rows derived from these traces: end-user feedback, issue links, "Why did this fail?" answers, online
 * scores, review-queue items and replay results. Datasets and experiments are copies the
 * user chose to keep, so they stay.
 */
async function deleteTraceRefs(db: Db, projectId: string, traceIds: string[]) {
  if (traceIds.length === 0) return;
  const projectIssues = db
    .select({ id: issues.id })
    .from(issues)
    .where(eq(issues.projectId, projectId));
  const projectBatches = db
    .select({ id: replayBatches.id })
    .from(replayBatches)
    .where(eq(replayBatches.projectId, projectId));
  await Promise.all([
    db
      .delete(issueTraces)
      .where(
        and(inArray(issueTraces.issueId, projectIssues), inArray(issueTraces.traceId, traceIds)),
      ),
    db
      .delete(traceExplanations)
      .where(
        and(
          eq(traceExplanations.projectId, projectId),
          inArray(traceExplanations.traceId, traceIds),
        ),
      ),
    db
      .delete(onlineScores)
      .where(and(eq(onlineScores.projectId, projectId), inArray(onlineScores.traceId, traceIds))),
    db
      .delete(feedback)
      .where(and(eq(feedback.projectId, projectId), inArray(feedback.traceId, traceIds))),
    db
      .delete(reviewItems)
      .where(and(eq(reviewItems.projectId, projectId), inArray(reviewItems.traceId, traceIds))),
    db
      .delete(replayBatchItems)
      .where(
        and(
          inArray(replayBatchItems.batchId, projectBatches),
          inArray(replayBatchItems.originalTraceId, traceIds),
        ),
      ),
  ]);
}

/** Deletes every matching trace (in batches) plus what was derived from it. Returns how many. */
export async function purgeTraces(
  db: Db,
  store: SpanStore,
  projectId: string,
  filter: DeleteFilter,
  batch = 5000,
): Promise<number> {
  let total = 0;
  for (;;) {
    const ids = await store.deleteTraces(projectId, filter, batch);
    await deleteTraceRefs(db, projectId, ids);
    total += ids.length;
    if (ids.length < batch) return total;
  }
}

/** Worker sweep: applies each project's retention. Returns traces deleted per project. */
export async function applyRetention(
  db: Db,
  store: SpanStore,
  now = new Date(),
): Promise<{ projectId: string; deleted: number }[]> {
  const rows = await db
    .select({ id: projects.id, days: projects.retentionDays })
    .from(projects)
    .where(isNotNull(projects.retentionDays));
  const out: { projectId: string; deleted: number }[] = [];
  for (const r of rows) {
    const before = new Date(now.getTime() - (r.days as number) * 86_400_000);
    const deleted = await purgeTraces(db, store, r.id, { before });
    if (deleted) out.push({ projectId: r.id, deleted });
  }
  return out;
}
