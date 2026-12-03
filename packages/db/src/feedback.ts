import { type FeedbackInput, feedbackValue } from "@agentscope/schema";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import type { Db } from "./client.ts";
import { feedback } from "./schema.ts";

export type FeedbackRow = typeof feedback.$inferSelect;

/** Upsert: the same end user (or anonymous) replaces their feedback on a trace. */
export async function saveFeedback(db: Db, projectId: string, f: FeedbackInput) {
  const row = {
    projectId,
    traceId: f.traceId,
    endUserId: f.userId ?? "",
    value: feedbackValue(f.score),
    comment: f.comment?.trim() || null,
    createdAt: new Date(),
  };
  await db
    .insert(feedback)
    .values(row)
    .onConflictDoUpdate({
      target: [feedback.projectId, feedback.traceId, feedback.endUserId],
      set: { value: row.value, comment: row.comment, createdAt: row.createdAt },
    });
}

export async function feedbackForTrace(
  db: Db,
  projectId: string,
  traceId: string,
): Promise<FeedbackRow[]> {
  return db
    .select()
    .from(feedback)
    .where(and(eq(feedback.projectId, projectId), eq(feedback.traceId, traceId)))
    .orderBy(desc(feedback.createdAt))
    .limit(20);
}

/** Traces with negative feedback (score < 0.5) since `since`, newest first: review queue source. */
export async function negativeFeedbackTraceIds(
  db: Db,
  projectId: string,
  since: Date,
  limit = 50,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ traceId: feedback.traceId, at: feedback.createdAt })
    .from(feedback)
    .where(
      and(
        eq(feedback.projectId, projectId),
        lt(feedback.value, 0.5),
        gte(feedback.createdAt, since),
      ),
    )
    .orderBy(desc(feedback.createdAt))
    .limit(limit * 2);
  return [...new Set(rows.map((r) => r.traceId))].slice(0, limit);
}
