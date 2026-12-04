import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { onlineScores, scoreRules } from "./schema.ts";

export type ScoreRule = typeof scoreRules.$inferSelect;

export interface ScoreRuleInput {
  name: string;
  agent?: string | null;
  /** 0–1. */
  sampleRate: number;
  rubric: string;
  model?: string;
  escalate?: boolean;
  monthlyBudgetUsd: number;
}

export const ONLINE_JUDGE_MODEL = "claude-haiku-5-5";
export const ONLINE_ESCALATE_MODEL = "claude-opus-5-5";

/** Start of the current calendar month, UTC. */
export function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function createScoreRule(db: Db, projectId: string, r: ScoreRuleInput) {
  const name = r.name.trim().slice(0, 100);
  const rubric = r.rubric.trim().slice(0, 4000);
  if (!name) throw new Error("Name is required");
  if (!rubric) throw new Error("Rubric is required");
  if (!(r.sampleRate > 0 && r.sampleRate <= 1)) throw new Error("Sample must be 0.1–100%");
  if (!(r.monthlyBudgetUsd > 0 && r.monthlyBudgetUsd <= 10_000))
    throw new Error("Monthly budget must be $0.01–$10,000");
  const [row] = await db
    .insert(scoreRules)
    .values({
      projectId,
      name,
      agent: r.agent?.trim().slice(0, 200) || null,
      sampleRate: r.sampleRate,
      rubric,
      model: r.model?.trim() || ONLINE_JUDGE_MODEL,
      escalate: r.escalate ?? true,
      monthlyBudgetUsd: r.monthlyBudgetUsd,
    })
    .returning();
  return row as ScoreRule;
}

export async function setScoreRuleEnabled(db: Db, projectId: string, id: string, enabled: boolean) {
  await db
    .update(scoreRules)
    .set({ enabled })
    .where(and(eq(scoreRules.projectId, projectId), eq(scoreRules.id, id)));
}

export async function deleteScoreRule(db: Db, projectId: string, id: string) {
  await db
    .delete(scoreRules)
    .where(and(eq(scoreRules.projectId, projectId), eq(scoreRules.id, id)));
}

export async function enabledScoreRules(db: Db, projectId: string): Promise<ScoreRule[]> {
  return db
    .select()
    .from(scoreRules)
    .where(and(eq(scoreRules.projectId, projectId), eq(scoreRules.enabled, true)));
}

/** Judge spend of a rule since the start of this month. */
export async function ruleSpend(db: Db, ruleId: string, now = new Date()): Promise<number> {
  const [r] = await db
    .select({ usd: sql<number>`coalesce(sum(${onlineScores.costUsd}), 0)::float8` })
    .from(onlineScores)
    .where(and(eq(onlineScores.ruleId, ruleId), gte(onlineScores.createdAt, monthStart(now))));
  return Number(r?.usd ?? 0);
}

export interface ScoreRuleStats extends ScoreRule {
  /** This month. */
  spendUsd: number;
  /** Last 7 days. */
  scored: number;
  avgScore: number | null;
  failing: number;
}

/** Rules with this month's spend and the last 7 days' results. */
export async function listScoreRules(
  db: Db,
  projectId: string,
  now = new Date(),
): Promise<ScoreRuleStats[]> {
  const week = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const month = monthStart(now).toISOString();
  const rows = await db
    .select({
      rule: scoreRules,
      spendUsd: sql<number>`coalesce(sum(${onlineScores.costUsd}) filter (where ${onlineScores.createdAt} >= ${month}::timestamptz), 0)::float8`,
      scored: sql<number>`count(${onlineScores.traceId}) filter (where ${onlineScores.createdAt} >= ${week}::timestamptz)::int`,
      avgScore: sql<
        number | null
      >`avg(${onlineScores.score}) filter (where ${onlineScores.createdAt} >= ${week}::timestamptz)::float8`,
      failing: sql<number>`count(*) filter (where ${onlineScores.createdAt} >= ${week}::timestamptz and ${onlineScores.score} < 0.5)::int`,
    })
    .from(scoreRules)
    .leftJoin(onlineScores, eq(onlineScores.ruleId, scoreRules.id))
    .where(eq(scoreRules.projectId, projectId))
    .groupBy(scoreRules.id)
    .orderBy(desc(scoreRules.createdAt));
  return rows.map((r) => ({
    ...r.rule,
    spendUsd: Number(r.spendUsd),
    scored: Number(r.scored),
    avgScore: r.avgScore == null ? null : Number(r.avgScore),
    failing: Number(r.failing),
  }));
}

export interface OnlineScoreInput {
  ruleId: string;
  traceId: string;
  score: number;
  reason?: string | null;
  judgedBy: string;
  costUsd: number;
}

/** Idempotent per (rule, trace): a rescan never double-scores or double-bills. */
export async function saveOnlineScore(db: Db, projectId: string, s: OnlineScoreInput) {
  await db
    .insert(onlineScores)
    .values({ ...s, projectId, reason: s.reason?.slice(0, 4000) ?? null })
    .onConflictDoNothing();
}

export async function hasOnlineScore(db: Db, ruleId: string, traceId: string) {
  const [r] = await db
    .select({ one: sql`1` })
    .from(onlineScores)
    .where(and(eq(onlineScores.ruleId, ruleId), eq(onlineScores.traceId, traceId)))
    .limit(1);
  return !!r;
}

export interface TraceScore {
  rule: string;
  score: number;
  reason: string | null;
  judgedBy: string;
  costUsd: number;
}

export async function onlineScoresForTrace(
  db: Db,
  projectId: string,
  traceId: string,
): Promise<TraceScore[]> {
  return db
    .select({
      rule: scoreRules.name,
      score: onlineScores.score,
      reason: onlineScores.reason,
      judgedBy: onlineScores.judgedBy,
      costUsd: onlineScores.costUsd,
    })
    .from(onlineScores)
    .innerJoin(scoreRules, eq(scoreRules.id, onlineScores.ruleId))
    .where(and(eq(onlineScores.projectId, projectId), eq(onlineScores.traceId, traceId)));
}

/** Online scores for many runs in one query (session turns). */
export async function onlineScoresForTraces(
  db: Db,
  projectId: string,
  traceIds: string[],
): Promise<Map<string, TraceScore[]>> {
  const out = new Map<string, TraceScore[]>();
  if (traceIds.length === 0) return out;
  const rows = await db
    .select({
      traceId: onlineScores.traceId,
      rule: scoreRules.name,
      score: onlineScores.score,
      reason: onlineScores.reason,
      judgedBy: onlineScores.judgedBy,
      costUsd: onlineScores.costUsd,
    })
    .from(onlineScores)
    .innerJoin(scoreRules, eq(scoreRules.id, onlineScores.ruleId))
    .where(and(eq(onlineScores.projectId, projectId), inArray(onlineScores.traceId, traceIds)));
  for (const { traceId, ...score } of rows) {
    const list = out.get(traceId) ?? [];
    list.push(score);
    out.set(traceId, list);
  }
  return out;
}

/** Quality of a set of runs: average online score and how many runs hit an issue. */
export async function traceQuality(
  db: Db,
  projectId: string,
  traceIds: string[],
): Promise<{ scored: number; avgScore: number | null; issueRuns: number }> {
  if (traceIds.length === 0) return { scored: 0, avgScore: null, issueRuns: 0 };
  const ids = sql`(${sql.join(
    traceIds.map((t) => sql`${t}`),
    sql`, `,
  )})`;
  const rows = await db.execute<{ scored: number; avg: number | null; issue_runs: number }>(sql`
    select
      (select count(*)::int from online_scores where project_id = ${projectId} and trace_id in ${ids}) as scored,
      (select avg(score)::float8 from online_scores where project_id = ${projectId} and trace_id in ${ids}) as avg,
      (select count(distinct it.trace_id)::int from issue_traces it join issues i on i.id = it.issue_id
        where i.project_id = ${projectId} and it.trace_id in ${ids}) as issue_runs
  `);
  const r = [...rows][0];
  return {
    scored: Number(r?.scored ?? 0),
    avgScore: r?.avg == null ? null : Number(r.avg),
    issueRuns: Number(r?.issue_runs ?? 0),
  };
}
