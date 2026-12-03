import { and, eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { traceExplanations } from "./schema.ts";

export type TraceExplanationRow = typeof traceExplanations.$inferSelect;

/** Marks a trace's explanation as pending for a new request (replacing any older one). */
export async function requestExplanation(
  db: Db,
  projectId: string,
  traceId: string,
  requestId: string,
) {
  const row = {
    projectId,
    traceId,
    status: "pending" as const,
    result: null,
    error: null,
    model: null,
    costUsd: null,
    requestId,
    updatedAt: new Date(),
  };
  await db
    .insert(traceExplanations)
    .values(row)
    .onConflictDoUpdate({
      target: [traceExplanations.projectId, traceExplanations.traceId],
      set: row,
    });
}

/** Stores the outcome; ignored if a newer request replaced this one. */
export async function saveExplanation(
  db: Db,
  projectId: string,
  traceId: string,
  requestId: string,
  o:
    | { status: "done"; result: unknown; model: string; costUsd: number | null }
    | { status: "error"; error: string },
): Promise<boolean> {
  const rows = await db
    .update(traceExplanations)
    .set({
      status: o.status,
      result: o.status === "done" ? o.result : null,
      error: o.status === "error" ? o.error.slice(0, 1000) : null,
      model: o.status === "done" ? o.model : null,
      costUsd: o.status === "done" && o.costUsd !== null ? String(o.costUsd) : null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(traceExplanations.projectId, projectId),
        eq(traceExplanations.traceId, traceId),
        eq(traceExplanations.requestId, requestId),
      ),
    )
    .returning({ traceId: traceExplanations.traceId });
  return rows.length > 0;
}

export async function getExplanation(db: Db, projectId: string, traceId: string) {
  const [row] = await db
    .select()
    .from(traceExplanations)
    .where(and(eq(traceExplanations.projectId, projectId), eq(traceExplanations.traceId, traceId)));
  return row ?? null;
}
