import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import type { Detection } from "./issue-detect.ts";
import { issues, issueTraces } from "./schema.ts";

export type Issue = typeof issues.$inferSelect;
export type IssueStatus = Issue["status"];

/** What happened to the issue: first time seen, back after being resolved, or neither. */
export type IssueEvent = "new" | "regressed" | null;

/**
 * Records one detection from one trace. Idempotent per (issue, trace): rescanning a
 * trace never double counts. A resolved issue that shows up again reopens ("regressed").
 */
export async function recordDetection(
  db: Db,
  projectId: string,
  traceId: string,
  d: Detection,
  at = new Date(),
): Promise<{ issue: Issue; event: IssueEvent }> {
  const [created] = await db
    .insert(issues)
    .values({
      projectId,
      fingerprint: d.fingerprint,
      kind: d.kind,
      title: d.title.slice(0, 300),
      agent: d.agent,
      culprit: d.culprit?.slice(0, 200) ?? null,
      firstSeen: at,
      lastSeen: at,
    })
    .onConflictDoNothing()
    .returning();
  const issue =
    created ??
    (
      await db
        .select()
        .from(issues)
        .where(and(eq(issues.projectId, projectId), eq(issues.fingerprint, d.fingerprint)))
    )[0];
  if (!issue) throw new Error("issue upsert failed");

  const fresh = await db
    .insert(issueTraces)
    .values({ issueId: issue.id, traceId, spanId: d.spanId, seenAt: at })
    .onConflictDoNothing()
    .returning({ traceId: issueTraces.traceId });
  if (fresh.length === 0) return { issue, event: null };

  const regressed = !created && issue.status === "resolved";
  const [updated] = await db
    .update(issues)
    .set({
      count: sql`${issues.count} + 1`,
      lastSeen: sql`greatest(${issues.lastSeen}, ${at.toISOString()}::timestamptz)`,
      lastTraceId: traceId,
      lastSpanId: d.spanId,
      title: d.title.slice(0, 300),
      ...(regressed ? { status: "open" as const, resolvedAt: null } : {}),
    })
    .where(eq(issues.id, issue.id))
    .returning();
  return { issue: updated ?? issue, event: created ? "new" : regressed ? "regressed" : null };
}

export interface ListIssuesOptions {
  status?: IssueStatus;
  limit?: number;
}

export function listIssues(db: Db, projectId: string, opts: ListIssuesOptions = {}) {
  return db
    .select()
    .from(issues)
    .where(
      and(
        eq(issues.projectId, projectId),
        opts.status ? eq(issues.status, opts.status) : undefined,
      ),
    )
    .orderBy(desc(issues.lastSeen))
    .limit(opts.limit ?? 200);
}

export async function countOpenIssues(db: Db, projectId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(issues)
    .where(and(eq(issues.projectId, projectId), eq(issues.status, "open")));
  return row?.n ?? 0;
}

export async function getIssue(db: Db, projectId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.projectId, projectId), eq(issues.id, id)));
  return row ?? null;
}

/** Most recent traces an issue was seen in. */
export function listIssueTraces(db: Db, issueId: string, limit = 50) {
  return db
    .select()
    .from(issueTraces)
    .where(eq(issueTraces.issueId, issueId))
    .orderBy(desc(issueTraces.seenAt))
    .limit(limit);
}

/** Issue counts per day over the last `days` days (for the sparkline). */
export async function issueDailyCounts(db: Db, issueId: string, days = 14, now = new Date()) {
  return (await issueDailyCountsMany(db, [issueId], days, now)).get(issueId) ?? [];
}

/** Runs per UTC day for several issues in one query (list sparklines). */
export async function issueDailyCountsMany(
  db: Db,
  issueIds: string[],
  days = 14,
  now = new Date(),
): Promise<Map<string, { day: string; n: number }[]>> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const out = new Map<string, { day: string; n: number }[]>();
  if (issueIds.length === 0) return out;
  const rows = await db
    .select({
      id: issueTraces.issueId,
      day: sql<string>`to_char(date_trunc('day', ${issueTraces.seenAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
      n: sql<number>`count(*)::int`,
    })
    .from(issueTraces)
    .where(
      and(
        inArray(issueTraces.issueId, issueIds),
        sql`${issueTraces.seenAt} >= ${since.toISOString()}::timestamptz`,
      ),
    )
    .groupBy(sql`1`, sql`2`);
  const byKey = new Map(rows.map((r) => [`${r.id}|${r.day}`, r.n]));
  const dayList = Array.from({ length: days }, (_, i) =>
    new Date(since.getTime() + (i + 1) * 86_400_000).toISOString().slice(0, 10),
  );
  for (const id of issueIds)
    out.set(
      id,
      dayList.map((day) => ({ day, n: byKey.get(`${id}|${day}`) ?? 0 })),
    );
  return out;
}

export async function setIssueStatus(
  db: Db,
  projectId: string,
  ids: string[],
  status: IssueStatus,
  now = new Date(),
) {
  const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (valid.length === 0) return 0;
  const rows = await db
    .update(issues)
    .set({ status, resolvedAt: status === "resolved" ? now : null })
    .where(and(eq(issues.projectId, projectId), inArray(issues.id, valid)))
    .returning({ id: issues.id });
  return rows.length;
}

/** Issues seen in one trace (shown on the trace page). */
export function issuesForTrace(db: Db, projectId: string, traceId: string) {
  return db
    .select({
      id: issues.id,
      kind: issues.kind,
      title: issues.title,
      status: issues.status,
      count: issues.count,
      spanId: issueTraces.spanId,
    })
    .from(issueTraces)
    .innerJoin(issues, eq(issues.id, issueTraces.issueId))
    .where(and(eq(issues.projectId, projectId), eq(issueTraces.traceId, traceId)));
}
