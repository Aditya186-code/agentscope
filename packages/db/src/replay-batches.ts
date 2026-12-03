import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { replayBatches, replayBatchItems } from "./schema.ts";

export type ReplayBatch = typeof replayBatches.$inferSelect;
export type ReplayBatchItem = typeof replayBatchItems.$inferSelect;

export async function createReplayBatch(
  db: Db,
  projectId: string,
  b: {
    name: string;
    source: string;
    edits: { system?: string; model?: string };
    items: { originalTraceId: string; spanId: string; replayTraceId: string }[];
  },
): Promise<ReplayBatch> {
  return db.transaction(async (tx) => {
    const [batch] = await tx
      .insert(replayBatches)
      .values({ projectId, name: b.name.slice(0, 200), source: b.source, edits: b.edits })
      .returning();
    if (!batch) throw new Error("failed to create batch");
    if (b.items.length)
      await tx.insert(replayBatchItems).values(b.items.map((i) => ({ ...i, batchId: batch.id })));
    return batch;
  });
}

export async function getReplayBatch(db: Db, projectId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [batch] = await db
    .select()
    .from(replayBatches)
    .where(and(eq(replayBatches.projectId, projectId), eq(replayBatches.id, id)));
  if (!batch) return null;
  const items = await db
    .select()
    .from(replayBatchItems)
    .where(eq(replayBatchItems.batchId, id))
    .orderBy(replayBatchItems.originalTraceId);
  return { ...batch, items };
}

/** Saves a finished item's verdict (computed once, then read from here). */
export async function setReplayVerdict(
  db: Db,
  batchId: string,
  replayTraceId: string,
  verdict: string,
  detail: string | null,
) {
  await db
    .update(replayBatchItems)
    .set({ verdict, detail: detail?.slice(0, 500) ?? null })
    .where(
      and(eq(replayBatchItems.batchId, batchId), eq(replayBatchItems.replayTraceId, replayTraceId)),
    );
}

/** Batches, newest first, with per-verdict counts. */
export async function listReplayBatches(db: Db, projectId: string, limit = 50) {
  const rows = await db
    .select({
      batch: replayBatches,
      total: sql<number>`count(${replayBatchItems.replayTraceId})::int`,
      done: sql<number>`count(${replayBatchItems.verdict})::int`,
      fixed: sql<number>`count(*) filter (where ${replayBatchItems.verdict} = 'fixed')::int`,
      broke: sql<number>`count(*) filter (where ${replayBatchItems.verdict} = 'broke')::int`,
    })
    .from(replayBatches)
    .leftJoin(replayBatchItems, eq(replayBatchItems.batchId, replayBatches.id))
    .where(eq(replayBatches.projectId, projectId))
    .groupBy(replayBatches.id)
    .orderBy(desc(replayBatches.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    ...r.batch,
    total: r.total,
    done: r.done,
    fixed: r.fixed,
    broke: r.broke,
  }));
}
