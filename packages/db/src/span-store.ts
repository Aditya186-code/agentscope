import type { ModelPrice } from "@agentscope/pricing";
import type { IngestEvent } from "@agentscope/schema";
import { and, asc, eq, getTableColumns, inArray, type SQL, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { mergeEvents } from "./merge.ts";
import { type SpanRow, spans } from "./schema.ts";

export interface TraceSummary {
  traceId: string;
  rootSpanId: string;
  name: string | null;
  input: unknown;
  status: "ok" | "error";
  startTime: Date | null;
  durationMs: number | null;
  spanCount: number;
  /** Steps that failed (0 when none). */
  errorCount: number;
  totalTokens: number;
  costUsd: number | null;
  userId: string | null;
  tags: string[] | null;
}

export interface TraceListPage {
  traces: TraceSummary[];
  /** Pass back as `cursor` to get the next (older) page; null when done. */
  nextCursor: string | null;
}

/** Runs tagged this are evals/CI, not production traffic. */
export const EVAL_TAG = "eval";
/** "prod" hides eval runs, "eval" shows only them; undefined shows everything. */
export type TraceEnv = "prod" | "eval";

export interface TraceFilters {
  env?: TraceEnv;
  /** Case-insensitive text match on the trace name, or any span's input, output or error. */
  q?: string;
  status?: "ok" | "error";
  /** Exact root span name. */
  name?: string;
  /** Any span in the trace used this model. */
  model?: string;
  tag?: string;
  userId?: string;
  /** Exact session id (multi-turn conversations). */
  sessionId?: string;
  /** Any LLM call in the trace used this prompt version (`prompt.version` attribute). */
  promptVersion?: string;
  since?: Date;
  /** Started before this (exclusive). */
  until?: Date;
  minCostUsd?: number;
  minDurationMs?: number;
  /** Only these traces (e.g. the runs behind an issue). Max 200. */
  traceIds?: string[];
  /**
   * A span in the trace is this component (`mcp:github`, see components.ts). With
   * `status: "error"`, that span itself failed.
   */
  component?: string;
}

/** One conversation: every trace that shares a session id. */
export interface SessionSummary {
  sessionId: string;
  traces: number;
  errors: number;
  firstAt: Date | null;
  lastAt: Date | null;
  costUsd: number;
  tokens: number;
  userId: string | null;
  /** Input of the first trace (what the user asked first). */
  firstInput: unknown;
}

/** One prompt version (system prompt + tools hash) and how its LLM calls did. */
export interface PromptVersionSummary {
  version: string;
  /** Most used model with it. */
  model: string | null;
  calls: number;
  traces: number;
  errors: number;
  firstSeen: Date | null;
  lastSeen: Date | null;
  avgMs: number | null;
  costUsd: number;
  tokens: number;
  /** Latest call, to show the prompt text. */
  sampleTraceId: string;
  sampleSpanId: string;
}

/** LLM token usage for one (model, prompt version) pair: the input to cost advice. */
export interface LlmUsageRow {
  model: string;
  promptVersion: string | null;
  calls: number;
  /** Uncached input tokens. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Smallest total prompt (input + cache read + write) of one call: a floor for the shared prefix. */
  minPromptTokens: number;
  costUsd: number;
}

export interface ListSessionsOptions {
  env?: TraceEnv;
  /** Sessions with a trace started since then (default: 7 days ago). */
  since?: Date;
  limit?: number;
}

export interface TraceFacets {
  names: string[];
  models: string[];
  tags: string[];
}

export interface ListTracesOptions {
  limit?: number;
  cursor?: string | null;
  filters?: TraceFilters;
}

/** Span without input/output payloads — what the tree/waterfall needs. */
export type SpanSummary = Omit<SpanRow, "input" | "output">;

export interface OverviewOptions {
  env?: TraceEnv;
  since: Date;
  /** Chart resolution. */
  bucketSeconds: number;
  /** End of the range (default now); used to fill empty buckets. */
  until?: Date;
}

/** A time window on root runs, optionally one environment. */
export interface RangeOptions {
  since: Date;
  /** Exclusive end (default: no bound). */
  until?: Date;
  env?: TraceEnv;
  limit?: number;
}

/**
 * One row of a breakdown. `by: "agent"` = root runs per agent name (count = runs,
 * errors = failed runs, p95 = run duration). `by: "model"` = LLM calls per model.
 */
export interface BreakdownRow {
  key: string;
  count: number;
  errors: number;
  costUsd: number;
  p95Ms: number | null;
}

/** One skill / sub-agent / MCP server / tool over a time window (Tools page). */
export interface ComponentRow {
  /** `kind:name`. */
  component: string;
  calls: number;
  errors: number;
  /** Runs that used it. */
  traces: number;
  /** Cost of the LLM calls made directly inside it (a sub-agent's own calls). */
  costUsd: number;
  p50Ms: number | null;
  p95Ms: number | null;
  lastSeen: Date | null;
  lastError: string | null;
  lastErrorTraceId: string | null;
}

export interface ComponentOptions extends RangeOptions {
  /** Only this kind (`skill`, `agent`, `mcp`, `tool`). */
  kind?: string;
  /** Only runs whose root span has this name (e.g. `claude_code.interaction`). */
  rootName?: string;
}

/** Root span name of a Claude Code / Agent SDK prompt. */
export const CLAUDE_CODE_ROOT = "claude_code.interaction";

/** Runs (prompts) grouped one way: all, by developer, by repo or by UTC day. */
export interface CodingGroup {
  key: string;
  prompts: number;
  sessions: number;
  developers: number;
  costUsd: number;
  tokens: number;
  /** Prompts where a tool call failed. */
  failed: number;
  lastAt: Date | null;
}

/** The Claude Code page: who uses it, where, what it costs, what slows it down. */
export interface CodingUsage {
  totals: CodingGroup;
  /** Key = user (email when Claude Code sends one). Most spend first. */
  byUser: CodingGroup[];
  /** Key = `owner/name` (from the `repo:` tag). Most spend first. */
  byRepo: CodingGroup[];
  /** Key = `YYYY-MM-DD`, oldest first; days without prompts are missing. */
  daily: CodingGroup[];
  /** Permission prompts (`claude_code.tool.blocked_on_user`). */
  waits: { count: number; totalMs: number; rejected: number };
  /** LLM calls by model, most spend first. */
  models: { model: string; calls: number; costUsd: number }[];
}

export interface CodingOptions extends RangeOptions {
  /** Default `claude_code.interaction`. */
  rootName?: string;
}

type CodingRow = {
  g: string;
  k: string;
  prompts: number | string;
  sessions: number | string;
  devs: number | string;
  cost: number | string | null;
  tokens: number | string | null;
  failed: number | string;
  last_at: string | Date | null;
};
type CodingSpanRow = {
  g: string;
  k: string;
  n: number | string;
  v: number | string | null;
  x: number | string;
};

/**
 * Both stores: the UNION rows of the two coding queries → CodingUsage. Group rows have
 * `g` = all / user / repo / day; span rows `g` = wait / model.
 */
export function codingUsage(
  groups: CodingRow[],
  spanRows: CodingSpanRow[],
  parseDate: (v: string | Date | null) => Date | null,
): CodingUsage {
  const group = (r: CodingRow): CodingGroup => ({
    key: r.k,
    prompts: Number(r.prompts),
    sessions: Number(r.sessions),
    developers: Number(r.devs),
    costUsd: Number(r.cost ?? 0),
    tokens: Number(r.tokens ?? 0),
    failed: Number(r.failed),
    lastAt: parseDate(r.last_at),
  });
  const of = (g: string) => groups.filter((r) => r.g === g).map(group);
  const bySpend = (a: CodingGroup, b: CodingGroup) =>
    b.costUsd - a.costUsd || b.prompts - a.prompts || a.key.localeCompare(b.key);
  const all = of("all")[0];
  const wait = spanRows.find((r) => r.g === "wait");
  return {
    totals:
      all && all.prompts > 0
        ? all
        : {
            key: "",
            prompts: 0,
            sessions: 0,
            developers: 0,
            costUsd: 0,
            tokens: 0,
            failed: 0,
            lastAt: null,
          },
    byUser: of("user").sort(bySpend),
    byRepo: of("repo").sort(bySpend),
    daily: of("day").sort((a, b) => a.key.localeCompare(b.key)),
    waits: {
      count: Number(wait?.n ?? 0),
      totalMs: Math.round(Number(wait?.v ?? 0)),
      rejected: Number(wait?.x ?? 0),
    },
    models: spanRows
      .filter((r) => r.g === "model")
      .map((r) => ({ model: r.k, calls: Number(r.n), costUsd: Number(r.v ?? 0) }))
      .sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls),
  };
}

/** Calls and failures of one component on one day (UTC). */
export interface ComponentDay {
  component: string;
  day: string;
  calls: number;
  errors: number;
}

/** A run, for the "most expensive runs" list. */
export interface CostlyTrace {
  traceId: string;
  name: string | null;
  costUsd: number;
  durationMs: number | null;
  hasError: boolean;
  startTime: Date | null;
}

export interface OverviewPoint {
  traces: number;
  errors: number;
  p50Ms: number | null;
  p95Ms: number | null;
  costUsd: number;
  tokens: number;
}

export interface Overview {
  /** One per bucket from `since` to `until`, empty buckets included. */
  buckets: Array<OverviewPoint & { t: Date }>;
  totals: OverviewPoint;
}

export interface WriteOptions {
  /** The project's custom model prices (lowercase model id → USD per 1M tokens). */
  prices?: Record<string, ModelPrice>;
}

/** SQL condition on a root span `r` for an environment (true when unset). */
/**
 * Lateral join `x` for a component span `c`: its Claude Code `claude_code.tool.execution`
 * child, which carries the tool's real outcome and run time (the tool span also covers the
 * permission prompt). Use with COMPONENT_ERR / COMPONENT_MS.
 */
const EXEC_CHILD = sql`left join lateral (
  select bool_or(e.status = 'error') as failed,
    (array_agg(e.error_message) filter (where e.status = 'error'))[1] as error_message,
    sum(extract(epoch from (e.end_time - e.start_time)) * 1000) as ms, count(*) as n
  from spans e
  where e.project_id = c.project_id and e.trace_id = c.trace_id and e.parent_id = c.id
    and e.name = 'claude_code.tool.execution'
) x on true`;
const COMPONENT_ERR = sql`(c.status = 'error' or coalesce(x.failed, false))`;
const COMPONENT_MS = sql`(case when x.n > 0 then x.ms else extract(epoch from (c.end_time - c.start_time)) * 1000 end)`;

function envSql(env: TraceEnv | undefined): SQL {
  if (env === "eval") return sql`${EVAL_TAG} = any(r.tags)`;
  if (env === "prod") return sql`not (${EVAL_TAG} = any(coalesce(r.tags, '{}')))`;
  return sql`true`;
}

/** All span reads/writes go through this (Postgres or ClickHouse). */
export type DeleteFilter = { before: Date } | { userId: string };

export interface SpanStore {
  writeEvents(projectId: string, events: IngestEvent[], opts?: WriteOptions): Promise<number>;
  getTrace(projectId: string, traceId: string): Promise<SpanRow[]>;
  listTraces(projectId: string, opts?: ListTracesOptions): Promise<TraceListPage>;
  getTraceFacets(projectId: string): Promise<TraceFacets>;
  /** Most recently active sessions first. */
  listSessions(projectId: string, opts?: ListSessionsOptions): Promise<SessionSummary[]>;
  /** Prompt versions seen since `since` (default 30 days), most recently used first. */
  listPromptVersions(
    projectId: string,
    opts?: ListSessionsOptions,
  ): Promise<PromptVersionSummary[]>;
  /** LLM usage since `since`, grouped by model and prompt version (top 100 by cost). */
  getLlmUsage(projectId: string, since: Date): Promise<LlmUsageRow[]>;
  /** Trace ids that used a prompt version (newest first). */
  promptVersionTraceIds(projectId: string, version: string, limit?: number): Promise<string[]>;
  getTraceSpans(projectId: string, traceId: string): Promise<SpanSummary[]>;
  getSpan(projectId: string, traceId: string, spanId: string): Promise<SpanRow | null>;
  /** Several spans with payloads in one query (e.g. every root of a session). Unknown refs are skipped. */
  getSpans(projectId: string, refs: { traceId: string; spanId: string }[]): Promise<SpanRow[]>;
  getOverview(projectId: string, opts: OverviewOptions): Promise<Overview>;
  /** Agents sorted by failed runs, or models sorted by cost. */
  getBreakdown(
    projectId: string,
    opts: RangeOptions & { by: "agent" | "model" },
  ): Promise<BreakdownRow[]>;
  /** Most expensive runs first. */
  topTracesByCost(projectId: string, opts: RangeOptions): Promise<CostlyTrace[]>;
  /** Components sorted by failures, then calls (max 200). */
  getComponents(projectId: string, opts: ComponentOptions): Promise<ComponentRow[]>;
  /** Claude Code / Agent SDK usage: totals, per developer, per repo, per day, waits, models. */
  getCodingUsage(projectId: string, opts: CodingOptions): Promise<CodingUsage>;
  /** Daily calls/failures for these components (max 50), for sparklines. */
  getComponentDays(
    projectId: string,
    components: string[],
    opts: RangeOptions,
  ): Promise<ComponentDay[]>;
  /**
   * Deletes up to `limit` whole traces that started before `before` or have a span with
   * `userId` (retention / GDPR), and returns their ids. Call again until it returns fewer.
   */
  deleteTraces(projectId: string, filter: DeleteFilter, limit?: number): Promise<string[]>;
}

/** Puts store rows on a regular time grid so charts show gaps as zero. */
export function fillBuckets(
  opts: OverviewOptions,
  rows: Array<OverviewPoint & { t: Date }>,
): Array<OverviewPoint & { t: Date }> {
  const step = opts.bucketSeconds * 1000;
  const start = Math.floor(opts.since.getTime() / step) * step;
  const end = (opts.until ?? new Date()).getTime();
  const byT = new Map(rows.map((r) => [Math.floor(r.t.getTime() / step) * step, r]));
  const out: Array<OverviewPoint & { t: Date }> = [];
  for (let t = start; t <= end && out.length < 2000; t += step)
    out.push(
      byT.get(t) ?? {
        t: new Date(t),
        traces: 0,
        errors: 0,
        p50Ms: null,
        p95Ms: null,
        costUsd: 0,
        tokens: 0,
      },
    );
  return out;
}

const { input: _input, output: _output, ...summaryColumns } = getTableColumns(spans);

/** Cursor = "<root start_time ISO>|<root span id>", ordered newest first. */
/**
 * Search text and where to look: `input:refund` / `output:"not found"` narrow it to span
 * inputs or outputs; plain text also matches the trace name and error messages.
 */
export function parseSearch(q: string): { text: string; field: "all" | "input" | "output" } {
  const m = q.trim().match(/^(input|output):\s*(.*)$/i);
  const field = (m?.[1]?.toLowerCase() as "input" | "output" | undefined) ?? "all";
  let text = (m ? (m[2] as string) : q).trim();
  if (text.length > 1 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  return { text, field };
}

export function decodeCursor(cursor: string | null | undefined): [Date, string] | null {
  if (!cursor) return null;
  const i = cursor.lastIndexOf("|");
  const date = new Date(cursor.slice(0, i));
  return i > 0 && !Number.isNaN(date.getTime()) ? [date, cursor.slice(i + 1)] : null;
}

const WRITE_CHUNK = 1000;

const KEY_COLUMNS = new Set(["project_id", "id", "created_at"]);

/** On conflict, keep existing values unless the new event provides one. */
const mergeOnConflict: Record<string, SQL> = Object.fromEntries(
  Object.entries(getTableColumns(spans))
    .filter(([, col]) => !KEY_COLUMNS.has(col.name))
    .map(([key, col]) => [key, sql.raw(`coalesce(excluded."${col.name}", "spans"."${col.name}")`)]),
);

export class PostgresSpanStore implements SpanStore {
  constructor(private readonly db: Db) {}

  /**
   * INSERT ... ON CONFLICT in chunks of 1,000 rows (Postgres allows 65,535 bound
   * parameters per statement; a span row has ~22). Returns rows written.
   */
  async writeEvents(
    projectId: string,
    events: IngestEvent[],
    opts?: WriteOptions,
  ): Promise<number> {
    const rows = mergeEvents(projectId, events, opts?.prices);
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      await this.db
        .insert(spans)
        .values(rows.slice(i, i + WRITE_CHUNK))
        .onConflictDoUpdate({ target: [spans.projectId, spans.id], set: mergeOnConflict });
    }
    return rows.length;
  }

  getTrace(projectId: string, traceId: string): Promise<SpanRow[]> {
    return this.db
      .select()
      .from(spans)
      .where(and(eq(spans.projectId, projectId), eq(spans.traceId, traceId)))
      .orderBy(sql`${spans.startTime} asc nulls last`, asc(spans.id));
  }

  /**
   * Newest traces first. One query: root spans via the partial index, then a
   * per-trace aggregate via the (project_id, trace_id) index.
   */
  async listTraces(projectId: string, opts: ListTracesOptions = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const cursor = decodeCursor(opts.cursor);
    const f = opts.filters ?? {};
    const where: SQL[] = [];
    const search = f.q ? parseSearch(f.q) : null;
    if (search?.text) {
      const like = `%${search.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const inSpan =
        search.field === "input"
          ? sql`m.input::text ilike ${like}`
          : search.field === "output"
            ? sql`m.output::text ilike ${like}`
            : sql`(m.input::text ilike ${like} or m.output::text ilike ${like} or m.error_message ilike ${like})`;
      const spanMatch = sql`exists (select 1 from spans m where m.project_id = r.project_id and m.trace_id = r.trace_id and ${inSpan})`;
      where.push(search.field === "all" ? sql`(r.name ilike ${like} or ${spanMatch})` : spanMatch);
    }
    if (f.name) where.push(sql`r.name = ${f.name}`);
    if (f.userId) where.push(sql`r.user_id = ${f.userId}`);
    if (f.sessionId) where.push(sql`r.session_id = ${f.sessionId}`);
    if (f.traceIds)
      where.push(
        f.traceIds.length
          ? sql`r.trace_id in (${sql.join(
              f.traceIds.slice(0, 200).map((id) => sql`${id}`),
              sql`, `,
            )})`
          : sql`false`,
      );
    if (f.tag) where.push(sql`${f.tag} = any(r.tags)`);
    if (f.env) where.push(envSql(f.env));
    if (f.since) where.push(sql`r.start_time >= ${f.since.toISOString()}::timestamptz`);
    if (f.until) where.push(sql`r.start_time < ${f.until.toISOString()}::timestamptz`);
    if (f.minDurationMs != null)
      where.push(sql`r.end_time - r.start_time >= ${f.minDurationMs} * interval '1 millisecond'`);
    if (f.model)
      where.push(
        sql`exists (select 1 from spans m where m.project_id = r.project_id and m.trace_id = r.trace_id and m.model = ${f.model})`,
      );
    if (f.promptVersion)
      where.push(
        sql`exists (select 1 from spans m where m.project_id = r.project_id and m.trace_id = r.trace_id and m.attributes->>'prompt.version' = ${f.promptVersion})`,
      );
    if (f.component)
      where.push(
        f.status === "error"
          ? sql`exists (select 1 from spans c ${EXEC_CHILD} where c.project_id = r.project_id and c.trace_id = r.trace_id and c.component = ${f.component} and ${COMPONENT_ERR})`
          : sql`exists (select 1 from spans m where m.project_id = r.project_id and m.trace_id = r.trace_id and m.component = ${f.component})`,
      );
    if (f.status === "error") where.push(sql`(a.has_error or r.status = 'error')`);
    if (f.status === "ok")
      where.push(sql`(not coalesce(a.has_error, false) and r.status is distinct from 'error')`);
    if (f.minCostUsd != null) where.push(sql`a.cost_usd >= ${f.minCostUsd}`);
    const extra = where.length ? sql`and ${sql.join(where, sql` and `)}` : sql``;
    const rows = await this.db.execute<{
      trace_id: string;
      root_span_id: string;
      name: string | null;
      input: unknown;
      status: string | null;
      start_time: string | null;
      end_time: string | null;
      span_count: number;
      error_count: number;
      total_tokens: string | null;
      cost_usd: string | null;
      has_error: boolean;
      user_id: string | null;
      tags: string[] | null;
    }>(sql`
      select r.trace_id, r.id as root_span_id, r.name, r.input, r.status, r.start_time, r.end_time,
             r.user_id, r.tags, a.span_count, a.error_count, a.total_tokens, a.cost_usd, a.has_error
      from spans r
      cross join lateral (
        select count(*)::int as span_count,
               sum(coalesce(s.prompt_tokens,0) + coalesce(s.completion_tokens,0)
                 + coalesce(s.cache_read_tokens,0) + coalesce(s.cache_write_tokens,0)) as total_tokens,
               sum(s.cost_usd) as cost_usd,
               bool_or(s.status = 'error') as has_error,
               (count(*) filter (where s.status = 'error'))::int as error_count
        from spans s
        where s.project_id = r.project_id and s.trace_id = r.trace_id
      ) a
      where r.project_id = ${projectId} and r.parent_id is null and r.start_time is not null
        ${cursor ? sql`and (r.start_time, r.id) < (${cursor[0].toISOString()}::timestamptz, ${cursor[1]})` : sql``}
        ${extra}
      order by r.start_time desc, r.id desc
      limit ${limit + 1}
    `);

    const list = [...rows];
    const page = list.slice(0, limit);
    const traces: TraceSummary[] = page.map((r) => {
      const start = r.start_time ? new Date(r.start_time) : null;
      const end = r.end_time ? new Date(r.end_time) : null;
      return {
        traceId: r.trace_id,
        rootSpanId: r.root_span_id,
        name: r.name,
        input: r.input,
        status: r.has_error || r.status === "error" ? "error" : "ok",
        startTime: start,
        durationMs: start && end ? end.getTime() - start.getTime() : null,
        spanCount: r.span_count,
        errorCount: r.error_count,
        totalTokens: Number(r.total_tokens ?? 0),
        costUsd: r.cost_usd === null ? null : Number(r.cost_usd),
        userId: r.user_id,
        tags: r.tags,
      };
    });
    const last = page.at(-1);
    const nextCursor =
      list.length > limit && last?.start_time
        ? `${new Date(last.start_time).toISOString()}|${last.root_span_id}`
        : null;
    return { traces, nextCursor };
  }

  async listSessions(projectId: string, opts: ListSessionsOptions = {}): Promise<SessionSummary[]> {
    const since = opts.since ?? new Date(Date.now() - 7 * 86_400_000);
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    const rows = await this.db.execute<{
      session_id: string;
      traces: number;
      errors: number;
      first_at: string | null;
      last_at: string | null;
      cost_usd: string | null;
      tokens: string | null;
      user_id: string | null;
      first_input: unknown;
    }>(sql`
      select r.session_id, count(*)::int as traces,
             count(*) filter (where a.has_error or r.status = 'error')::int as errors,
             min(r.start_time) as first_at, max(coalesce(r.end_time, r.start_time)) as last_at,
             sum(a.cost_usd) as cost_usd, sum(a.tokens) as tokens, max(r.user_id) as user_id,
             (array_agg(r.input order by r.start_time asc))[1] as first_input
      from spans r
      cross join lateral (
        select sum(s.cost_usd) as cost_usd,
               sum(coalesce(s.prompt_tokens,0) + coalesce(s.completion_tokens,0)
                 + coalesce(s.cache_read_tokens,0) + coalesce(s.cache_write_tokens,0)) as tokens,
               bool_or(s.status = 'error') as has_error
        from spans s where s.project_id = r.project_id and s.trace_id = r.trace_id
      ) a
      where r.project_id = ${projectId} and r.parent_id is null and r.session_id is not null
        and r.start_time >= ${since.toISOString()}::timestamptz and ${envSql(opts.env)}
      group by r.session_id
      order by last_at desc
      limit ${limit}
    `);
    return [...rows].map((r) => ({
      sessionId: r.session_id,
      traces: r.traces,
      errors: r.errors,
      firstAt: r.first_at ? new Date(r.first_at) : null,
      lastAt: r.last_at ? new Date(r.last_at) : null,
      costUsd: Number(r.cost_usd ?? 0),
      tokens: Number(r.tokens ?? 0),
      userId: r.user_id,
      firstInput: r.first_input,
    }));
  }

  async listPromptVersions(
    projectId: string,
    opts: ListSessionsOptions = {},
  ): Promise<PromptVersionSummary[]> {
    const since = opts.since ?? new Date(Date.now() - 30 * 86_400_000);
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const rows = await this.db.execute<{
      version: string;
      model: string | null;
      calls: number;
      traces: number;
      errors: number;
      first_seen: string | null;
      last_seen: string | null;
      avg_ms: number | null;
      cost_usd: string | null;
      tokens: string | null;
      sample_trace: string;
      sample_span: string;
    }>(sql`
      select attributes->>'prompt.version' as version, mode() within group (order by model) as model,
             count(*)::int as calls, count(distinct trace_id)::int as traces,
             count(*) filter (where status = 'error')::int as errors,
             min(start_time) as first_seen, max(start_time) as last_seen,
             avg(extract(epoch from (end_time - start_time)) * 1000)::float8 as avg_ms,
             sum(cost_usd) as cost_usd,
             sum(coalesce(prompt_tokens,0) + coalesce(completion_tokens,0)
               + coalesce(cache_read_tokens,0) + coalesce(cache_write_tokens,0)) as tokens,
             (array_agg(trace_id order by start_time desc))[1] as sample_trace,
             (array_agg(id order by start_time desc))[1] as sample_span
      from spans
      where project_id = ${projectId} and type = 'llm' and attributes ? 'prompt.version'
        and start_time >= ${since.toISOString()}::timestamptz
      group by 1 order by last_seen desc limit ${limit}
    `);
    return [...rows].map((r) => ({
      version: r.version,
      model: r.model,
      calls: r.calls,
      traces: r.traces,
      errors: r.errors,
      firstSeen: r.first_seen ? new Date(r.first_seen) : null,
      lastSeen: r.last_seen ? new Date(r.last_seen) : null,
      avgMs: r.avg_ms == null ? null : Number(r.avg_ms),
      costUsd: Number(r.cost_usd ?? 0),
      tokens: Number(r.tokens ?? 0),
      sampleTraceId: r.sample_trace,
      sampleSpanId: r.sample_span,
    }));
  }

  async getLlmUsage(projectId: string, since: Date): Promise<LlmUsageRow[]> {
    const rows = await this.db.execute<{
      model: string;
      pv: string | null;
      calls: number;
      inp: string;
      outp: string;
      cr: string;
      cw: string;
      min_prompt: string;
      cost: string | null;
    }>(sql`
      select model, attributes->>'prompt.version' as pv, count(*)::int as calls,
             sum(coalesce(prompt_tokens,0)) as inp, sum(coalesce(completion_tokens,0)) as outp,
             sum(coalesce(cache_read_tokens,0)) as cr, sum(coalesce(cache_write_tokens,0)) as cw,
             min(coalesce(prompt_tokens,0) + coalesce(cache_read_tokens,0) + coalesce(cache_write_tokens,0)) as min_prompt,
             sum(cost_usd) as cost
      from spans
      where project_id = ${projectId} and type = 'llm' and model is not null
        and start_time >= ${since.toISOString()}::timestamptz and end_time is not null
      group by 1, 2 order by cost desc nulls last limit 100
    `);
    return [...rows].map((r) => ({
      model: r.model,
      promptVersion: r.pv,
      calls: r.calls,
      inputTokens: Number(r.inp),
      outputTokens: Number(r.outp),
      cacheReadTokens: Number(r.cr),
      cacheWriteTokens: Number(r.cw),
      minPromptTokens: Number(r.min_prompt),
      costUsd: Number(r.cost ?? 0),
    }));
  }

  async promptVersionTraceIds(projectId: string, version: string, limit = 500) {
    const rows = await this.db.execute<{ trace_id: string }>(sql`
      select trace_id from spans
      where project_id = ${projectId} and type = 'llm' and attributes->>'prompt.version' = ${version}
      group by trace_id order by max(start_time) desc limit ${Math.min(limit, 5000)}
    `);
    return [...rows].map((r) => r.trace_id);
  }

  /** Values for the filter dropdowns, from the last 30 days. */
  async getTraceFacets(projectId: string): Promise<TraceFacets> {
    const since = sql`now() - interval '30 days'`;
    const [names, models, tags] = await Promise.all([
      this.db.execute<{ v: string }>(sql`
        select distinct name as v from spans
        where project_id = ${projectId} and parent_id is null and name is not null and start_time >= ${since}
        order by 1 limit 100`),
      this.db.execute<{ v: string }>(sql`
        select distinct model as v from spans
        where project_id = ${projectId} and model is not null and start_time >= ${since}
        order by 1 limit 100`),
      this.db.execute<{ v: string }>(sql`
        select distinct unnest(tags) as v from spans
        where project_id = ${projectId} and parent_id is null and start_time >= ${since}
        order by 1 limit 100`),
    ]);
    const vals = (rows: Iterable<{ v: string }>) => [...rows].map((r) => r.v);
    return { names: vals(names), models: vals(models), tags: vals(tags) };
  }

  async getOverview(projectId: string, opts: OverviewOptions): Promise<Overview> {
    const since = opts.since.toISOString();
    const traces = sql`
      select r.start_time, extract(epoch from (r.end_time - r.start_time)) * 1000 as dur_ms,
             a.has_error or r.status = 'error' as is_error, a.cost_usd, a.tokens
      from spans r
      cross join lateral (
        select coalesce(bool_or(s.status = 'error'), false) as has_error,
               coalesce(sum(s.cost_usd), 0) as cost_usd,
               coalesce(sum(coalesce(s.prompt_tokens,0) + coalesce(s.completion_tokens,0)
                 + coalesce(s.cache_read_tokens,0) + coalesce(s.cache_write_tokens,0)), 0) as tokens
        from spans s where s.project_id = r.project_id and s.trace_id = r.trace_id
      ) a
      where r.project_id = ${projectId} and r.parent_id is null
        and r.start_time >= ${since}::timestamptz and ${envSql(opts.env)}
        and ${opts.until ? sql`r.start_time < ${opts.until.toISOString()}::timestamptz` : sql`true`}`;
    const agg = sql`count(*)::int as traces, count(*) filter (where is_error)::int as errors,
      percentile_cont(0.5) within group (order by dur_ms) as p50,
      percentile_cont(0.95) within group (order by dur_ms) as p95,
      coalesce(sum(cost_usd), 0) as cost, coalesce(sum(tokens), 0) as tokens`;
    type Row = {
      t?: string;
      traces: number;
      errors: number;
      p50: number | null;
      p95: number | null;
      cost: string;
      tokens: string;
    };
    const [buckets, totals] = await Promise.all([
      this.db.execute<Row>(sql`
        select to_timestamp(floor(extract(epoch from start_time) / ${opts.bucketSeconds}) * ${opts.bucketSeconds}) as t, ${agg}
        from (${traces}) x group by 1 order by 1`),
      this.db.execute<Row>(sql`select ${agg} from (${traces}) x`),
    ]);
    const point = (r: Row | undefined): OverviewPoint => ({
      traces: r?.traces ?? 0,
      errors: r?.errors ?? 0,
      p50Ms: r?.p50 == null ? null : Math.round(Number(r.p50)),
      p95Ms: r?.p95 == null ? null : Math.round(Number(r.p95)),
      costUsd: Number(r?.cost ?? 0),
      tokens: Number(r?.tokens ?? 0),
    });
    return {
      buckets: fillBuckets(
        opts,
        [...buckets].map((b) => ({ t: new Date(b.t as string), ...point(b) })),
      ),
      totals: point([...totals][0]),
    };
  }

  async getBreakdown(
    projectId: string,
    opts: RangeOptions & { by: "agent" | "model" },
  ): Promise<BreakdownRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 50);
    const window = (col: SQL) =>
      sql`${col} >= ${opts.since.toISOString()}::timestamptz and ${
        opts.until ? sql`${col} < ${opts.until.toISOString()}::timestamptz` : sql`true`
      }`;
    type Row = { key: string; n: number; errors: number; cost: string; p95: number | null };
    const rows =
      opts.by === "agent"
        ? await this.db.execute<Row>(sql`
            select coalesce(r.name, '(unnamed)') as key, count(*)::int as n,
                   count(*) filter (where a.has_error or r.status = 'error')::int as errors,
                   coalesce(sum(a.cost_usd), 0) as cost,
                   percentile_cont(0.95) within group (order by extract(epoch from (r.end_time - r.start_time)) * 1000) as p95
            from spans r
            cross join lateral (
              select bool_or(s.status = 'error') as has_error, sum(s.cost_usd) as cost_usd
              from spans s where s.project_id = r.project_id and s.trace_id = r.trace_id
            ) a
            where r.project_id = ${projectId} and r.parent_id is null
              and ${window(sql`r.start_time`)} and ${envSql(opts.env)}
            group by 1 order by errors desc, n desc limit ${limit}`)
        : await this.db.execute<Row>(sql`
            select s.model as key, count(*)::int as n,
                   count(*) filter (where s.status = 'error')::int as errors,
                   coalesce(sum(s.cost_usd), 0) as cost,
                   percentile_cont(0.95) within group (order by extract(epoch from (s.end_time - s.start_time)) * 1000) as p95
            from spans s
            join spans r on r.project_id = s.project_id and r.trace_id = s.trace_id and r.parent_id is null
            where s.project_id = ${projectId} and s.model is not null
              and ${window(sql`s.start_time`)} and ${envSql(opts.env)}
            group by 1 order by cost desc limit ${limit}`);
    return [...rows].map((r) => ({
      key: r.key,
      count: r.n,
      errors: r.errors,
      costUsd: Number(r.cost),
      p95Ms: r.p95 == null ? null : Math.round(Number(r.p95)),
    }));
  }

  async getComponents(projectId: string, opts: ComponentOptions): Promise<ComponentRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 200);
    const until = opts.until
      ? sql`c.start_time < ${opts.until.toISOString()}::timestamptz`
      : sql`true`;
    const rows = await this.db.execute<{
      component: string;
      n: number;
      errors: number;
      traces: number;
      cost: string | null;
      p50: number | null;
      p95: number | null;
      last_seen: string | null;
      last_error: string | null;
      last_error_trace: string | null;
    }>(sql`
      select c.component, count(*)::int as n,
             count(*) filter (where ${COMPONENT_ERR})::int as errors,
             count(distinct c.trace_id)::int as traces,
             coalesce(sum(k.cost), 0) as cost,
             percentile_cont(0.5) within group (order by ${COMPONENT_MS}) as p50,
             percentile_cont(0.95) within group (order by ${COMPONENT_MS}) as p95,
             max(c.start_time) as last_seen,
             (array_agg(coalesce(case when c.status = 'error' then c.error_message end, x.error_message, c.error_message, 'error') order by c.start_time desc) filter (where ${COMPONENT_ERR}))[1] as last_error,
             (array_agg(c.trace_id order by c.start_time desc) filter (where ${COMPONENT_ERR}))[1] as last_error_trace
      from spans c
      join spans r on r.project_id = c.project_id and r.trace_id = c.trace_id and r.parent_id is null
      ${EXEC_CHILD}
      left join lateral (
        select sum(s.cost_usd) as cost from spans s
        where s.project_id = c.project_id and s.trace_id = c.trace_id and s.parent_id = c.id
      ) k on true
      where c.project_id = ${projectId} and c.component is not null
        and c.start_time >= ${opts.since.toISOString()}::timestamptz and ${until}
        and ${opts.kind ? sql`c.component like ${`${opts.kind}:%`}` : sql`true`}
        and ${opts.rootName ? sql`r.name = ${opts.rootName}` : sql`true`}
        and ${envSql(opts.env)}
      group by 1 order by errors desc, n desc, 1 limit ${limit}`);
    return [...rows].map((r) => ({
      component: r.component,
      calls: r.n,
      errors: r.errors,
      traces: r.traces,
      costUsd: Number(r.cost ?? 0),
      p50Ms: r.p50 == null ? null : Math.round(Number(r.p50)),
      p95Ms: r.p95 == null ? null : Math.round(Number(r.p95)),
      lastSeen: r.last_seen ? new Date(r.last_seen) : null,
      lastError: r.last_error,
      lastErrorTraceId: r.last_error_trace,
    }));
  }

  async getCodingUsage(projectId: string, opts: CodingOptions): Promise<CodingUsage> {
    const root = opts.rootName ?? CLAUDE_CODE_ROOT;
    const window = sql`r.start_time >= ${opts.since.toISOString()}::timestamptz and ${
      opts.until ? sql`r.start_time < ${opts.until.toISOString()}::timestamptz` : sql`true`
    }`;
    const runs = sql`
      select r.trace_id, r.session_id, coalesce(r.user_id, '(unknown)') as user_id,
        coalesce((select substr(t, 6) from unnest(r.tags) t where t like 'repo:%' limit 1), '') as repo,
        to_char(date_trunc('day', r.start_time at time zone 'UTC'), 'YYYY-MM-DD') as day,
        r.start_time, a.cost, a.tokens, a.failed
      from spans r
      cross join lateral (
        select coalesce(sum(s.cost_usd), 0) as cost,
          coalesce(sum(coalesce(s.prompt_tokens, 0) + coalesce(s.completion_tokens, 0)
            + coalesce(s.cache_read_tokens, 0) + coalesce(s.cache_write_tokens, 0)), 0) as tokens,
          coalesce(bool_or(s.status = 'error'), false) as failed
        from spans s where s.project_id = r.project_id and s.trace_id = r.trace_id
      ) a
      where r.project_id = ${projectId} and r.parent_id is null and r.name = ${root}
        and ${window} and ${envSql(opts.env)}`;
    const agg = sql`count(*)::int as prompts, count(distinct session_id)::int as sessions,
      count(distinct user_id)::int as devs, coalesce(sum(cost), 0) as cost,
      coalesce(sum(tokens), 0)::bigint as tokens, count(*) filter (where failed)::int as failed,
      max(start_time) as last_at`;
    const inRuns = sql`join spans r on r.project_id = s.project_id and r.trace_id = s.trace_id
      and r.parent_id is null and r.name = ${root} and ${window} and ${envSql(opts.env)}`;
    const [groups, spanRows] = await Promise.all([
      this.db.execute<CodingRow>(sql`
        with runs as (${runs})
        select 'all' as g, '' as k, ${agg} from runs
        union all select 'user', user_id, ${agg} from runs group by user_id
        union all select 'repo', repo, ${agg} from runs where repo <> '' group by repo
        union all select 'day', day, ${agg} from runs group by day`),
      this.db.execute<CodingSpanRow>(sql`
        select 'wait' as g, '' as k, count(*)::int as n,
          coalesce(sum(extract(epoch from (s.end_time - s.start_time)) * 1000), 0) as v,
          count(*) filter (where s.attributes->>'decision' = 'reject')::int as x
        from spans s ${inRuns}
        where s.project_id = ${projectId} and s.name = 'claude_code.tool.blocked_on_user'
        union all
        select 'model', s.model, count(*)::int, coalesce(sum(s.cost_usd), 0), 0
        from spans s ${inRuns}
        where s.project_id = ${projectId} and s.type = 'llm' and s.model is not null
        group by s.model`),
    ]);
    return codingUsage([...groups], [...spanRows], (v) => (v ? new Date(v) : null));
  }

  async getComponentDays(
    projectId: string,
    components: string[],
    opts: RangeOptions,
  ): Promise<ComponentDay[]> {
    const list = components.slice(0, 50);
    if (list.length === 0) return [];
    const until = opts.until
      ? sql`c.start_time < ${opts.until.toISOString()}::timestamptz`
      : sql`true`;
    const rows = await this.db.execute<{
      component: string;
      day: string;
      n: number;
      errors: number;
    }>(sql`
      select c.component, to_char(date_trunc('day', c.start_time at time zone 'UTC'), 'YYYY-MM-DD') as day,
             count(*)::int as n, count(*) filter (where ${COMPONENT_ERR})::int as errors
      from spans c
      join spans r on r.project_id = c.project_id and r.trace_id = c.trace_id and r.parent_id is null
      ${EXEC_CHILD}
      where c.project_id = ${projectId}
        and c.component in (${sql.join(
          list.map((x) => sql`${x}`),
          sql`, `,
        )})
        and c.start_time >= ${opts.since.toISOString()}::timestamptz and ${until}
        and ${envSql(opts.env)}
      group by 1, 2 order by 1, 2`);
    return [...rows].map((r) => ({
      component: r.component,
      day: r.day,
      calls: r.n,
      errors: r.errors,
    }));
  }

  async topTracesByCost(projectId: string, opts: RangeOptions): Promise<CostlyTrace[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 50);
    const rows = await this.db.execute<{
      trace_id: string;
      name: string | null;
      cost: string;
      dur_ms: number | null;
      has_error: boolean;
      start_time: string | null;
    }>(sql`
      select r.trace_id, r.name, a.cost_usd as cost, a.has_error or r.status = 'error' as has_error,
             extract(epoch from (r.end_time - r.start_time)) * 1000 as dur_ms, r.start_time
      from spans r
      cross join lateral (
        select coalesce(sum(s.cost_usd), 0) as cost_usd, coalesce(bool_or(s.status = 'error'), false) as has_error
        from spans s where s.project_id = r.project_id and s.trace_id = r.trace_id
      ) a
      where r.project_id = ${projectId} and r.parent_id is null
        and r.start_time >= ${opts.since.toISOString()}::timestamptz
        and ${opts.until ? sql`r.start_time < ${opts.until.toISOString()}::timestamptz` : sql`true`}
        and ${envSql(opts.env)} and a.cost_usd > 0
      order by a.cost_usd desc limit ${limit}`);
    return [...rows].map((r) => ({
      traceId: r.trace_id,
      name: r.name,
      costUsd: Number(r.cost),
      durationMs: r.dur_ms == null ? null : Math.round(Number(r.dur_ms)),
      hasError: Boolean(r.has_error),
      startTime: r.start_time ? new Date(r.start_time) : null,
    }));
  }

  getTraceSpans(projectId: string, traceId: string): Promise<SpanSummary[]> {
    return this.db
      .select(summaryColumns)
      .from(spans)
      .where(and(eq(spans.projectId, projectId), eq(spans.traceId, traceId)))
      .orderBy(sql`${spans.startTime} asc nulls last`, asc(spans.id));
  }

  async getSpan(projectId: string, traceId: string, spanId: string): Promise<SpanRow | null> {
    const [row] = await this.db
      .select()
      .from(spans)
      .where(and(eq(spans.projectId, projectId), eq(spans.traceId, traceId), eq(spans.id, spanId)))
      .limit(1);
    return row ?? null;
  }

  async getSpans(
    projectId: string,
    refs: { traceId: string; spanId: string }[],
  ): Promise<SpanRow[]> {
    if (refs.length === 0) return [];
    const pairs = sql.join(
      refs.slice(0, 1000).map((r) => sql`(${r.traceId}, ${r.spanId})`),
      sql`, `,
    );
    return this.db
      .select()
      .from(spans)
      .where(
        and(eq(spans.projectId, projectId), sql`(${spans.traceId}, ${spans.id}) in (${pairs})`),
      );
  }

  async deleteTraces(projectId: string, filter: DeleteFilter, limit = 5000): Promise<string[]> {
    const rows =
      "before" in filter
        ? await this.db
            .select({ id: spans.traceId })
            .from(spans)
            .where(eq(spans.projectId, projectId))
            .groupBy(spans.traceId)
            .having(sql`min(${spans.startTime}) < ${filter.before.toISOString()}::timestamptz`)
            .limit(limit)
        : await this.db
            .selectDistinct({ id: spans.traceId })
            .from(spans)
            .where(and(eq(spans.projectId, projectId), eq(spans.userId, filter.userId)))
            .limit(limit);
    const ids = rows.map((r) => r.id);
    if (ids.length)
      await this.db
        .delete(spans)
        .where(and(eq(spans.projectId, projectId), inArray(spans.traceId, ids)));
    return ids;
  }
}
