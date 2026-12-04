import type { IngestEvent } from "@agentscope/schema";
import type { ClickHouseClient } from "@clickhouse/client";
import { mergeEvents } from "../merge.ts";
import type { SpanInsert, SpanRow } from "../schema.ts";
import {
  type BreakdownRow,
  CLAUDE_CODE_ROOT,
  type CodingOptions,
  type CodingUsage,
  type ComponentDay,
  type ComponentOptions,
  type ComponentRow,
  type CostlyTrace,
  codingUsage,
  type DeleteFilter,
  decodeCursor,
  EVAL_TAG,
  fillBuckets,
  type ListSessionsOptions,
  type ListTracesOptions,
  type LlmUsageRow,
  type Overview,
  type OverviewOptions,
  type PromptVersionSummary,
  parseSearch,
  type RangeOptions,
  type SessionSummary,
  type SpanStore,
  type SpanSummary,
  type TraceEnv,
  type TraceFacets,
  type TraceListPage,
  type TraceSummary,
  type WriteOptions,
} from "../span-store.ts";

/** Plain-text start of a span input, for the trace list and search. */
export function previewText(input: unknown, max = 500): string | null {
  if (input == null) return null;
  let text: string;
  if (typeof input === "string") text = input;
  else if (typeof input === "object" && !Array.isArray(input)) {
    const vals = Object.values(input as Record<string, unknown>);
    text = vals.length === 1 && typeof vals[0] === "string" ? vals[0] : JSON.stringify(input);
  } else text = JSON.stringify(input);
  return text.slice(0, max);
}

const toCh = (d: Date | null | undefined) =>
  d ? d.toISOString().replace("T", " ").replace("Z", "") : null;
/** Open-ended `until` (DateTime64 tops out at 2299). */
const FAR_FUTURE = new Date("2299-01-01T00:00:00.000Z");
/** Span start inside {since}..{until}. */
const WINDOW = "start_time >= {since:DateTime64(3)} AND start_time < {until:DateTime64(3)}";
const fromCh = (s: string | null) => (s ? new Date(`${s.replace(" ", "T")}Z`) : null);
const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));
const parse = (s: string | null): unknown => {
  if (s == null) return null;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

function toRow(r: SpanInsert, now: string) {
  return {
    project_id: r.projectId,
    trace_id: r.traceId,
    span_id: r.id,
    parent_id: r.parentId ?? null,
    name: r.name ?? null,
    type: r.type ?? null,
    status: r.status ?? null,
    error_message: r.errorMessage ?? null,
    start_time: toCh(r.startTime as Date | undefined),
    end_time: toCh(r.endTime as Date | undefined),
    input: json(r.input),
    input_preview: r.startTime ? previewText(r.input) : null,
    output: json(r.output),
    model: r.model ?? null,
    provider: r.provider ?? null,
    prompt_tokens: r.promptTokens ?? null,
    completion_tokens: r.completionTokens ?? null,
    cache_read_tokens: r.cacheReadTokens ?? null,
    cache_write_tokens: r.cacheWriteTokens ?? null,
    cost_usd: r.costUsd == null ? null : Number(r.costUsd),
    session_id: r.sessionId ?? null,
    user_id: r.userId ?? null,
    tags: r.tags ?? [],
    attributes: r.attributes && Object.keys(r.attributes).length ? json(r.attributes) : null,
    component: r.component ?? null,
    created_at: now,
  };
}

/** Collapses not-yet-merged parts: one row per span. */
const SPAN_COLUMNS = `
  span_id, anyLast(parent_id) AS parent_id, anyLast(name) AS name,
  anyLast(type) AS type, anyLast(status) AS status, anyLast(error_message) AS error_message,
  anyLast(start_time) AS start_time, anyLast(end_time) AS end_time, anyLast(model) AS model,
  anyLast(provider) AS provider, anyLast(prompt_tokens) AS prompt_tokens,
  anyLast(completion_tokens) AS completion_tokens, anyLast(cache_read_tokens) AS cache_read_tokens,
  anyLast(cache_write_tokens) AS cache_write_tokens, anyLast(cost_usd) AS cost_usd,
  anyLast(session_id) AS session_id, anyLast(user_id) AS user_id,
  groupUniqArrayArray(tags) AS tags, anyLast(attributes) AS attributes,
  anyLast(component) AS component, min(created_at) AS created_at`;

interface ChSpan {
  span_id: string;
  trace_id: string;
  parent_id: string | null;
  name: string | null;
  type: string | null;
  status: string | null;
  error_message: string | null;
  start_time: string | null;
  end_time: string | null;
  model: string | null;
  provider: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  cost_usd: number | null;
  session_id: string | null;
  user_id: string | null;
  tags: string[];
  attributes: string | null;
  component: string | null;
  created_at: string;
  input?: string | null;
  output?: string | null;
}

function toSummary(projectId: string, r: ChSpan): SpanSummary {
  return {
    projectId,
    id: r.span_id,
    traceId: r.trace_id,
    parentId: r.parent_id,
    name: r.name,
    type: r.type as SpanSummary["type"],
    status: r.status as SpanSummary["status"],
    errorMessage: r.error_message,
    startTime: fromCh(r.start_time),
    endTime: fromCh(r.end_time),
    model: r.model,
    provider: r.provider,
    promptTokens: r.prompt_tokens,
    completionTokens: r.completion_tokens,
    cacheReadTokens: r.cache_read_tokens,
    cacheWriteTokens: r.cache_write_tokens,
    costUsd: r.cost_usd == null ? null : r.cost_usd.toFixed(8),
    sessionId: r.session_id,
    userId: r.user_id,
    tags: r.tags.length ? r.tags : null,
    attributes: parse(r.attributes) as Record<string, string> | null,
    component: r.component ?? null,
    createdAt: fromCh(r.created_at) ?? new Date(0),
  };
}

const byStart = (a: SpanSummary, b: SpanSummary) =>
  (a.startTime?.getTime() ?? Number.POSITIVE_INFINITY) -
    (b.startTime?.getTime() ?? Number.POSITIVE_INFINITY) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * One row per component span matching `cond`: span_id, tid, comp, err,
 * em, st, dur. Claude Code records a tool's outcome and run time on a child
 * `claude_code.tool.execution` span (the tool span also covers the permission prompt), so
 * that child's failure, error and duration win when it exists. `execCond` bounds the
 * children scanned (e.g. the same time window). FINAL merges each span's start + end rows
 * at read time (3x faster here than a second GROUP BY span_id pass).
 */
const componentSpans = (cond: string, execCond: string) => `
  SELECT c.span_id AS span_id, c.tid AS tid, c.comp AS comp, greatest(c.err, x.xerr) AS err,
    if(c.err = 0 AND x.xerr = 1, x.xem, c.em) AS em, c.st AS st,
    if(x.has = 1, x.xdur, c.dur) AS dur
  FROM (
    SELECT span_id, trace_id AS tid, component AS comp,
      toUInt8(ifNull(status = 'error', 0)) AS err, ifNull(error_message, 'error') AS em,
      start_time AS st, dateDiff('millisecond', start_time, end_time) AS dur
    FROM spans FINAL
    WHERE project_id = {projectId:String} AND component IS NOT NULL AND ${cond}
  ) AS c
  LEFT JOIN (
    SELECT parent_id AS pid, toUInt8(1) AS has, max(e) AS xerr, anyIf(em, e = 1) AS xem,
      sum(d) AS xdur
    FROM (
      SELECT parent_id, toUInt8(ifNull(status = 'error', 0)) AS e,
        ifNull(error_message, 'error') AS em, dateDiff('millisecond', start_time, end_time) AS d
      FROM spans FINAL
      WHERE project_id = {projectId:String} AND name = 'claude_code.tool.execution'
        AND parent_id IS NOT NULL AND ${execCond}
    ) GROUP BY pid
  ) AS x ON x.pid = c.span_id`;

/** Per-trace rollup from `traces` (one GROUP BY: parts may not be merged yet). */
const TRACE_ROLLUP = `
  SELECT trace_id,
    anyLast(root_span_id) AS root_span_id, anyLast(name) AS name,
    anyLast(input_preview) AS input_preview, min(start_time) AS start_time,
    max(end_time) AS end_time, anyLast(user_id) AS user_id, anyLast(session_id) AS session_id,
    groupUniqArrayArray(tags) AS tags, groupUniqArrayArray(models) AS models,
    max(has_error) AS has_error, uniqExactMerge(span_ids) AS span_count,
    sum(total_tokens) AS total_tokens, sum(cost_usd) AS cost_usd
  FROM traces
  WHERE project_id = {projectId:String}
  GROUP BY trace_id`;

/** HAVING condition on a rolled-up `tags` array for an environment. */
const envCh = (env: TraceEnv | undefined, col: string) =>
  env === "eval"
    ? `has(${col}, '${EVAL_TAG}')`
    : env === "prod"
      ? `NOT has(${col}, '${EVAL_TAG}')`
      : "1";

export class ClickHouseSpanStore implements SpanStore {
  constructor(private readonly ch: ClickHouseClient) {}

  async writeEvents(
    projectId: string,
    events: IngestEvent[],
    opts?: WriteOptions,
  ): Promise<number> {
    const rows = mergeEvents(projectId, events, opts?.prices);
    if (rows.length === 0) return 0;
    const now = toCh(new Date());
    await this.ch.insert({
      table: "spans",
      values: rows.map((r) => toRow(r, now as string)),
      format: "JSONEachRow",
      clickhouse_settings: { date_time_input_format: "best_effort" },
    });
    return rows.length;
  }

  private async spans(projectId: string, traceId: string, spanId?: string, payloads = false) {
    const rs = await this.ch.query({
      query: `SELECT ${SPAN_COLUMNS}
        ${payloads ? ", anyLast(input) AS input, anyLast(output) AS output" : ""}
        FROM spans
        WHERE project_id = {projectId:String} AND trace_id = {traceId:String}
        ${spanId ? "AND span_id = {spanId:String}" : ""}
        GROUP BY span_id`,
      query_params: { projectId, traceId, spanId },
      format: "JSONEachRow",
    });
    // trace_id isn't selected (an alias would shadow the WHERE column); it's the param.
    return (await rs.json<Omit<ChSpan, "trace_id">>()).map((r) => ({ ...r, trace_id: traceId }));
  }

  async getTraceSpans(projectId: string, traceId: string): Promise<SpanSummary[]> {
    return (await this.spans(projectId, traceId)).map((r) => toSummary(projectId, r)).sort(byStart);
  }

  async getTrace(projectId: string, traceId: string): Promise<SpanRow[]> {
    const rows = await this.spans(projectId, traceId, undefined, true);
    return rows
      .map((r) => ({
        ...toSummary(projectId, r),
        input: parse(r.input ?? null),
        output: parse(r.output ?? null),
      }))
      .sort(byStart);
  }

  async getSpan(projectId: string, traceId: string, spanId: string): Promise<SpanRow | null> {
    const [r] = await this.spans(projectId, traceId, spanId, true);
    return r
      ? {
          ...toSummary(projectId, r),
          input: parse(r.input ?? null),
          output: parse(r.output ?? null),
        }
      : null;
  }

  async getSpans(
    projectId: string,
    refs: { traceId: string; spanId: string }[],
  ): Promise<SpanRow[]> {
    if (refs.length === 0) return [];
    const list = refs.slice(0, 1000);
    const rs = await this.ch.query({
      query: `SELECT trace_id AS t, ${SPAN_COLUMNS}, anyLast(input) AS input, anyLast(output) AS output
        FROM spans
        WHERE project_id = {projectId:String}
          AND trace_id IN {traceIds:Array(String)} AND span_id IN {spanIds:Array(String)}
          AND (trace_id, span_id) IN (SELECT arrayJoin(arrayZip({traceIds:Array(String)}, {spanIds:Array(String)})))
        GROUP BY trace_id, span_id`,
      query_params: {
        projectId,
        traceIds: list.map((r) => r.traceId),
        spanIds: list.map((r) => r.spanId),
      },
      format: "JSONEachRow",
    });
    return (await rs.json<Omit<ChSpan, "trace_id"> & { t: string }>()).map((r) => {
      const row = { ...r, trace_id: r.t };
      return {
        ...toSummary(projectId, row),
        input: parse(r.input ?? null),
        output: parse(r.output ?? null),
      };
    });
  }

  /**
   * Two phases, so a page costs ~the same at 1M spans as at 1k:
   * 1. Find the page's trace ids. Filters on root-span fields (name, user, tag,
   *    time, search) run as WHERE on root rows only, which skips every child
   *    row; filters on whole-trace values (status, model, cost, duration) add
   *    just the aggregates they need.
   * 2. Load the full summary for those ≤ 50 traces.
   */
  async listSessions(projectId: string, opts: ListSessionsOptions = {}): Promise<SessionSummary[]> {
    const since = opts.since ?? new Date(Date.now() - 7 * 86_400_000);
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    // Per trace first (rows of a trace may be unmerged), then per session.
    const rows = await this.ch
      .query({
        query: `SELECT session_id, count() AS traces, sum(err) AS errors,
                  min(st) AS first_at, max(greatest(ifNull(et, st), st)) AS last_at,
                  sum(cost) AS cost_usd, sum(tok) AS tokens, any(uid) AS user_id,
                  argMin(inp, st) AS first_input
                FROM (
                  SELECT trace_id, anyLast(session_id) AS session_id, min(start_time) AS st,
                    max(end_time) AS et, max(has_error) AS err, sum(cost_usd) AS cost,
                    sum(total_tokens) AS tok, anyLast(user_id) AS uid, anyLast(input_preview) AS inp,
                    groupUniqArrayArray(tags) AS tg
                  FROM traces
                  WHERE project_id = {projectId:String} AND trace_id IN (
                    SELECT trace_id FROM traces WHERE project_id = {projectId:String}
                      AND session_id IS NOT NULL AND start_time >= {since:DateTime64(3)})
                  GROUP BY trace_id
                )
                WHERE session_id IS NOT NULL AND st IS NOT NULL AND ${envCh(opts.env, "tg")}
                GROUP BY session_id ORDER BY last_at DESC LIMIT {limit:UInt32}`,
        query_params: { projectId, since: toCh(since), limit },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{
          session_id: string;
          traces: string | number;
          errors: string | number;
          first_at: string | null;
          last_at: string | null;
          cost_usd: number;
          tokens: string | number;
          user_id: string | null;
          first_input: string | null;
        }>(),
      );
    return rows.map((r) => ({
      sessionId: r.session_id,
      traces: Number(r.traces),
      errors: Number(r.errors),
      firstAt: fromCh(r.first_at),
      lastAt: fromCh(r.last_at),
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
    // One row per span first (parts may be unmerged), then per version.
    const rows = await this.ch
      .query({
        query: `SELECT v AS version, topK(1)(m)[1] AS model, count() AS calls,
                  uniqExact(trace_id) AS traces, countIf(st = 'error') AS errors,
                  min(t0) AS first_seen, max(t0) AS last_seen,
                  avgIf(dateDiff('millisecond', t0, t1), t1 IS NOT NULL) AS avg_ms,
                  sum(c) AS cost_usd, sum(tok) AS tokens,
                  argMax(trace_id, t0) AS sample_trace, argMax(span_id, t0) AS sample_span
                FROM (
                  SELECT span_id, trace_id,
                    JSONExtractString(anyLast(attributes), 'prompt.version') AS v,
                    anyLast(model) AS m, anyLast(status) AS st, anyLast(start_time) AS t0,
                    anyLast(end_time) AS t1, ifNull(anyLast(cost_usd), 0) AS c,
                    ifNull(anyLast(prompt_tokens), 0) + ifNull(anyLast(completion_tokens), 0)
                      + ifNull(anyLast(cache_read_tokens), 0) + ifNull(anyLast(cache_write_tokens), 0) AS tok
                  FROM spans
                  WHERE project_id = {projectId:String} AND span_id IN (
                    SELECT span_id FROM spans WHERE project_id = {projectId:String}
                      AND type = 'llm' AND start_time >= {since:DateTime64(3)})
                  GROUP BY span_id, trace_id
                )
                WHERE v != ''
                GROUP BY v ORDER BY last_seen DESC LIMIT {limit:UInt32}`,
        query_params: { projectId, since: toCh(since), limit },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{
          version: string;
          model: string | null;
          calls: string | number;
          traces: string | number;
          errors: string | number;
          first_seen: string | null;
          last_seen: string | null;
          avg_ms: number | null;
          cost_usd: number;
          tokens: string | number;
          sample_trace: string;
          sample_span: string;
        }>(),
      );
    return rows.map((r) => ({
      version: r.version,
      model: r.model || null,
      calls: Number(r.calls),
      traces: Number(r.traces),
      errors: Number(r.errors),
      firstSeen: fromCh(r.first_seen),
      lastSeen: fromCh(r.last_seen),
      avgMs: r.avg_ms == null || Number.isNaN(Number(r.avg_ms)) ? null : Number(r.avg_ms),
      costUsd: Number(r.cost_usd ?? 0),
      tokens: Number(r.tokens ?? 0),
      sampleTraceId: r.sample_trace,
      sampleSpanId: r.sample_span,
    }));
  }

  async getLlmUsage(projectId: string, since: Date): Promise<LlmUsageRow[]> {
    const rows = await this.ch
      .query({
        query: `SELECT m AS model, v AS pv, count() AS calls, sum(i) AS inp, sum(o) AS outp,
                  sum(r_) AS cr, sum(w_) AS cw, min(i + r_ + w_) AS min_prompt, sum(c) AS cost
                FROM (
                  SELECT span_id, anyLast(model) AS m,
                    JSONExtractString(anyLast(attributes), 'prompt.version') AS v,
                    ifNull(anyLast(prompt_tokens), 0) AS i, ifNull(anyLast(completion_tokens), 0) AS o,
                    ifNull(anyLast(cache_read_tokens), 0) AS r_, ifNull(anyLast(cache_write_tokens), 0) AS w_,
                    ifNull(anyLast(cost_usd), 0) AS c, anyLast(end_time) AS et
                  FROM spans
                  WHERE project_id = {projectId:String} AND span_id IN (
                    SELECT span_id FROM spans WHERE project_id = {projectId:String}
                      AND type = 'llm' AND start_time >= {since:DateTime64(3)})
                  GROUP BY span_id
                )
                WHERE m IS NOT NULL AND et IS NOT NULL
                GROUP BY m, v ORDER BY cost DESC LIMIT 100`,
        query_params: { projectId, since: toCh(since) },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{
          model: string;
          pv: string;
          calls: string | number;
          inp: string | number;
          outp: string | number;
          cr: string | number;
          cw: string | number;
          min_prompt: string | number;
          cost: number;
        }>(),
      );
    return rows.map((r) => ({
      model: r.model,
      promptVersion: r.pv || null,
      calls: Number(r.calls),
      inputTokens: Number(r.inp),
      outputTokens: Number(r.outp),
      cacheReadTokens: Number(r.cr),
      cacheWriteTokens: Number(r.cw),
      minPromptTokens: Number(r.min_prompt),
      costUsd: Number(r.cost ?? 0),
    }));
  }

  async promptVersionTraceIds(projectId: string, version: string, limit = 500) {
    const rows = await this.ch
      .query({
        query: `SELECT trace_id FROM spans
                WHERE project_id = {projectId:String} AND type = 'llm'
                  AND JSONExtractString(attributes, 'prompt.version') = {version:String}
                GROUP BY trace_id ORDER BY max(start_time) DESC LIMIT {limit:UInt32}`,
        query_params: { projectId, version, limit: Math.min(limit, 5000) },
        format: "JSONEachRow",
      })
      .then((r) => r.json<{ trace_id: string }>());
    return rows.map((r) => r.trace_id);
  }

  async listTraces(projectId: string, opts: ListTracesOptions = {}): Promise<TraceListPage> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const cursor = decodeCursor(opts.cursor);
    const f = opts.filters ?? {};
    const params: Record<string, unknown> = { projectId, limit: limit + 1 };
    const where: string[] = [];
    const having: string[] = ["a_start IS NOT NULL", "a_root IS NOT NULL"];
    const aggs = new Set<string>();
    /** Adds a condition with its bound parameter. */
    const add = (list: string[], cond: string, key?: string, value?: unknown) => {
      if (key) params[key] = value;
      list.push(cond);
    };

    const search = f.q ? parseSearch(f.q) : null;
    if (search?.text) {
      const has = (col: string) =>
        `positionCaseInsensitiveUTF8(ifNull(${col}, ''), {q:String}) > 0`;
      const inSpan =
        search.field === "all"
          ? `(${has("input")} OR ${has("output")} OR ${has("error_message")})`
          : has(search.field);
      // created_at (insert time) >= since prunes old spans; end rows carry no start_time.
      const spanMatch = `trace_id IN (SELECT trace_id FROM spans WHERE project_id = {projectId:String}${f.since ? " AND created_at >= {since:DateTime64(3)}" : ""} AND ${inSpan})`;
      add(
        where,
        search.field === "all" ? `(${has("name")} OR ${spanMatch})` : spanMatch,
        "q",
        search.text,
      );
    }
    if (f.name) add(where, "name = {name:String}", "name", f.name);
    if (f.userId) add(where, "user_id = {userId:String}", "userId", f.userId);
    if (f.sessionId) add(where, "session_id = {sessionId:String}", "sessionId", f.sessionId);
    if (f.traceIds)
      add(where, "trace_id IN {traceIds:Array(String)}", "traceIds", f.traceIds.slice(0, 200));
    if (f.promptVersion)
      add(
        where,
        `trace_id IN (SELECT trace_id FROM spans WHERE project_id = {projectId:String}
          AND JSONExtractString(attributes, 'prompt.version') = {promptVersion:String})`,
        "promptVersion",
        f.promptVersion,
      );
    if (f.component)
      add(
        where,
        f.status === "error"
          ? `trace_id IN (SELECT tid FROM (${componentSpans("component = {component:String}", "1")})
              WHERE err = 1)`
          : `trace_id IN (SELECT trace_id FROM spans WHERE project_id = {projectId:String}
              AND component = {component:String})`,
        "component",
        f.component,
      );
    if (f.tag) add(where, "has(tags, {tag:String})", "tag", f.tag);
    if (f.since) add(where, "start_time >= {since:DateTime64(3)}", "since", toCh(f.since));
    if (f.until) add(where, "start_time < {until:DateTime64(3)}", "until", toCh(f.until));
    if (cursor) {
      params.cTime = toCh(cursor[0]);
      params.cId = cursor[1];
      having.push("(a_start, a_root) < ({cTime:DateTime64(3)}, {cId:String})");
    }
    // Whole-trace filters need every row of the trace, not just the root.
    const agg = (expr: string, cond: string, key?: string, value?: unknown) => {
      aggs.add(expr);
      add(having, cond, key, value);
    };
    if (f.model)
      agg(
        "groupUniqArrayArray(models) AS a_models",
        "has(a_models, {model:String})",
        "model",
        f.model,
      );
    if (f.env) agg("groupUniqArrayArray(tags) AS a_tags", envCh(f.env, "a_tags"));
    if (f.status) agg("max(has_error) AS a_err", `a_err = ${f.status === "error" ? 1 : 0}`);
    if (f.minCostUsd != null)
      agg("sum(cost_usd) AS a_cost", "a_cost >= {minCost:Float64}", "minCost", f.minCostUsd);
    if (f.minDurationMs != null)
      agg(
        "max(end_time) AS a_end",
        "dateDiff('millisecond', a_start, a_end) >= {minDur:Int64}",
        "minDur",
        f.minDurationMs,
      );

    const rootOnly = aggs.size === 0;
    const ids = await this.ch
      .query({
        query: rootOnly
          ? `SELECT trace_id, min(start_time) AS a_start, anyLast(root_span_id) AS a_root
             FROM traces
             WHERE project_id = {projectId:String} AND root_span_id IS NOT NULL
               ${where.length ? `AND ${where.join(" AND ")}` : ""}
             GROUP BY trace_id HAVING ${having.join(" AND ")}
             ORDER BY a_start DESC, a_root DESC LIMIT {limit:UInt32}`
          : `SELECT trace_id, min(start_time) AS a_start, anyLast(root_span_id) AS a_root,
               ${[...aggs].join(", ")}
             FROM traces
             WHERE project_id = {projectId:String}
               ${where.length ? `AND trace_id IN (SELECT trace_id FROM traces WHERE project_id = {projectId:String} AND root_span_id IS NOT NULL AND ${where.join(" AND ")})` : ""}
             GROUP BY trace_id HAVING ${having.join(" AND ")}
             ORDER BY a_start DESC, a_root DESC LIMIT {limit:UInt32}`,
        query_params: params,
        format: "JSONEachRow",
        clickhouse_settings: { optimize_aggregation_in_order: 1 },
      })
      .then((r) => r.json<{ trace_id: string }>());
    if (ids.length === 0) return { traces: [], nextCursor: null };

    const rs = await this.ch.query({
      query: `${TRACE_ROLLUP.replace("GROUP BY trace_id", "AND trace_id IN {ids:Array(String)} GROUP BY trace_id")}
        ORDER BY start_time DESC, root_span_id DESC`,
      query_params: { projectId, ids: ids.slice(0, limit).map((r) => r.trace_id) },
      format: "JSONEachRow",
    });
    const rows = await rs.json<{
      trace_id: string;
      root_span_id: string;
      name: string | null;
      input_preview: string | null;
      start_time: string;
      end_time: string | null;
      user_id: string | null;
      tags: string[];
      has_error: number;
      span_count: string | number;
      total_tokens: string | number;
      cost_usd: number;
    }>();
    // Failed-step counts, only for traces that failed (usually a handful per page).
    const failed = rows.filter((r) => r.has_error).map((r) => r.trace_id);
    const errCounts = new Map<string, number>();
    if (failed.length) {
      const es = await this.ch
        .query({
          query: `SELECT trace_id, countIf(st = 'error') AS n FROM (
                    SELECT trace_id, span_id, anyLast(status) AS st FROM spans
                    WHERE project_id = {projectId:String} AND trace_id IN {ids:Array(String)}
                    GROUP BY trace_id, span_id)
                  GROUP BY trace_id`,
          query_params: { projectId, ids: failed },
          format: "JSONEachRow",
        })
        .then((r) => r.json<{ trace_id: string; n: string | number }>());
      for (const e of es) errCounts.set(e.trace_id, Number(e.n));
    }
    const traces: TraceSummary[] = rows.map((r) => {
      const start = fromCh(r.start_time);
      const end = fromCh(r.end_time);
      return {
        traceId: r.trace_id,
        rootSpanId: r.root_span_id,
        name: r.name,
        input: r.input_preview,
        status: r.has_error ? "error" : "ok",
        startTime: start,
        durationMs: start && end ? end.getTime() - start.getTime() : null,
        spanCount: Number(r.span_count),
        errorCount: errCounts.get(r.trace_id) ?? 0,
        totalTokens: Number(r.total_tokens),
        costUsd: r.cost_usd > 0 ? r.cost_usd : null,
        userId: r.user_id,
        tags: r.tags.length ? r.tags : null,
      };
    });
    const last = traces.at(-1);
    const nextCursor =
      ids.length > limit && last?.startTime
        ? `${last.startTime.toISOString()}|${last.rootSpanId}`
        : null;
    return { traces, nextCursor };
  }

  async getTraceFacets(projectId: string): Promise<TraceFacets> {
    const rs = await this.ch.query({
      query: `SELECT
          arraySlice(arraySort(groupUniqArrayIf(name, name IS NOT NULL)), 1, 100) AS names,
          arraySlice(arraySort(groupUniqArrayArray(models)), 1, 100) AS models,
          arraySlice(arraySort(groupUniqArrayArray(tags)), 1, 100) AS tags
        FROM (${TRACE_ROLLUP} HAVING start_time >= now64(3) - INTERVAL 30 DAY)`,
      query_params: { projectId },
      format: "JSONEachRow",
    });
    const [r] = await rs.json<TraceFacets>();
    return r ?? { names: [], models: [], tags: [] };
  }

  async getOverview(projectId: string, opts: OverviewOptions): Promise<Overview> {
    const params = {
      projectId,
      since: toCh(opts.since),
      until: toCh(opts.until ?? FAR_FUTURE),
      bucket: opts.bucketSeconds,
    };
    const inner = `${TRACE_ROLLUP} HAVING start_time >= {since:DateTime64(3)} AND start_time < {until:DateTime64(3)} AND root_span_id IS NOT NULL AND ${envCh(opts.env, "tags")}`;
    const [buckets, totals] = await Promise.all([
      this.ch
        .query({
          query: `SELECT toUnixTimestamp(toStartOfInterval(start_time, INTERVAL {bucket:UInt32} SECOND)) AS t,
              count() AS traces, countIf(has_error = 1) AS errors,
              quantileIf(0.5)(dateDiff('millisecond', start_time, end_time), end_time IS NOT NULL) AS p50,
              quantileIf(0.95)(dateDiff('millisecond', start_time, end_time), end_time IS NOT NULL) AS p95,
              sum(cost_usd) AS cost, sum(total_tokens) AS tokens
            FROM (${inner}) GROUP BY t ORDER BY t`,
          query_params: params,
          format: "JSONEachRow",
        })
        .then((r) => r.json<Record<string, number | string>>()),
      this.ch
        .query({
          query: `SELECT count() AS traces, countIf(has_error = 1) AS errors,
              quantileIf(0.5)(dateDiff('millisecond', start_time, end_time), end_time IS NOT NULL) AS p50,
              quantileIf(0.95)(dateDiff('millisecond', start_time, end_time), end_time IS NOT NULL) AS p95,
              sum(cost_usd) AS cost, sum(total_tokens) AS tokens
            FROM (${inner})`,
          query_params: params,
          format: "JSONEachRow",
        })
        .then((r) => r.json<Record<string, number | string>>()),
    ]);
    const num = (v: unknown) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
    const point = (r: Record<string, number | string> | undefined) => ({
      traces: Number(r?.traces ?? 0),
      errors: Number(r?.errors ?? 0),
      p50Ms: r && Number(r.traces) > 0 ? num(r.p50) : null,
      p95Ms: r && Number(r.traces) > 0 ? num(r.p95) : null,
      costUsd: Number(r?.cost ?? 0),
      tokens: Number(r?.tokens ?? 0),
    });
    return {
      buckets: fillBuckets(
        opts,
        buckets.map((b) => ({ t: new Date(Number(b.t) * 1000), ...point(b) })),
      ),
      totals: point(totals[0]),
    };
  }

  /** Root runs in a window (one row per trace), as a subquery. */
  private runs(opts: RangeOptions) {
    const params = {
      since: toCh(opts.since),
      until: toCh(opts.until ?? FAR_FUTURE),
    };
    const q = `${TRACE_ROLLUP} HAVING start_time >= {since:DateTime64(3)} AND start_time < {until:DateTime64(3)}
      AND root_span_id IS NOT NULL AND ${envCh(opts.env, "tags")}`;
    return { q, params };
  }

  /**
   * Trace ids of root runs in the window matching env / root name, read straight off the
   * root rows of `traces` (no rollup), so it is cheap to use as an IN (...) prefilter.
   */
  private rootIds(opts: RangeOptions & { rootName?: string }) {
    const named = opts.rootName ? " AND name = {rootName:String}" : "";
    return {
      q: `SELECT trace_id FROM traces WHERE project_id = {projectId:String}
        AND root_span_id IS NOT NULL AND start_time >= {since:DateTime64(3)}
        AND start_time < {until:DateTime64(3)} AND ${envCh(opts.env, "tags")}${named}`,
      params: {
        since: toCh(opts.since),
        until: toCh(opts.until ?? FAR_FUTURE),
        rootName: opts.rootName ?? "",
      },
    };
  }

  /** Restricts span queries to runs in the window that match env / root name (if set). */
  private runFilter(opts: ComponentOptions, col: string) {
    if (!opts.env && !opts.rootName) return { cond: "", params: {} };
    const { q, params } = this.rootIds(opts);
    return { cond: `AND ${col} IN (${q})`, params };
  }

  async getComponents(projectId: string, opts: ComponentOptions): Promise<ComponentRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 200, 1), 200);
    const runs = this.runFilter(opts, "tid");
    const window = WINDOW;
    const rows = await this.ch
      .query({
        query: `SELECT comp AS component, count() AS n, countIf(err = 1) AS errors,
            uniqExact(tid) AS traces, sum(ifNull(k.kc, 0)) AS cost,
            quantileIf(0.5)(dur, dur IS NOT NULL) AS p50, quantileIf(0.95)(dur, dur IS NOT NULL) AS p95,
            max(st) AS last_seen, argMaxIf(em, st, err = 1) AS last_error,
            argMaxIf(tid, st, err = 1) AS last_error_trace
          FROM (${componentSpans(
            `${opts.kind ? "startsWith(component, {kind:String}) AND " : ""}${window}`,
            window,
          )}) AS c
          LEFT JOIN (
            SELECT parent_id AS pid, sum(ifNull(cost_usd, 0)) AS kc
            FROM spans FINAL
            WHERE project_id = {projectId:String} AND type = 'llm' AND ${window}
              AND parent_id IS NOT NULL AND trace_id IN (
                SELECT trace_id FROM spans WHERE project_id = {projectId:String}
                  AND startsWith(component, 'agent:') AND ${window})
            GROUP BY pid
          ) AS k ON k.pid = c.span_id
          WHERE 1 ${runs.cond}
          GROUP BY comp ORDER BY errors DESC, n DESC, comp LIMIT {limit:UInt32}`,
        query_params: {
          projectId,
          since: toCh(opts.since),
          until: toCh(opts.until ?? FAR_FUTURE),
          kind: `${opts.kind ?? ""}:`,
          limit,
          ...runs.params,
        },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{
          component: string;
          n: string | number;
          errors: string | number;
          traces: string | number;
          cost: number;
          p50: number | null;
          p95: number | null;
          last_seen: string | null;
          last_error: string;
          last_error_trace: string;
        }>(),
      );
    const ms = (v: number | null) =>
      v == null || Number.isNaN(Number(v)) ? null : Math.round(Number(v));
    return rows.map((r) => {
      const errors = Number(r.errors);
      return {
        component: r.component,
        calls: Number(r.n),
        errors,
        traces: Number(r.traces),
        costUsd: Number(r.cost ?? 0),
        p50Ms: ms(r.p50),
        p95Ms: ms(r.p95),
        lastSeen: fromCh(r.last_seen),
        lastError: errors > 0 ? r.last_error || "error" : null,
        lastErrorTraceId: errors > 0 ? r.last_error_trace || null : null,
      };
    });
  }

  async getCodingUsage(projectId: string, opts: CodingOptions): Promise<CodingUsage> {
    const ids = this.rootIds({ ...opts, rootName: opts.rootName ?? CLAUDE_CODE_ROOT });
    const query_params = { projectId, ...ids.params };
    const json = <T>(query: string) =>
      this.ch.query({ query, query_params, format: "JSONEachRow" }).then((r) => r.json<T>());
    type G = Parameters<typeof codingUsage>[0][number];
    type S = Parameters<typeof codingUsage>[1][number];
    // grouping(u, repo, day): a bit is 1 when that column is aggregated away (first = MSB).
    const [groups, spanRows] = await Promise.all([
      json<G & { gid: number }>(`
        SELECT grouping(u, repo, day) AS gid,
          multiIf(gid = 3, 'user', gid = 5, 'repo', gid = 6, 'day', 'all') AS g,
          multiIf(gid = 3, u, gid = 5, repo, gid = 6, day, '') AS k,
          count() AS prompts, uniqExact(session_id) AS sessions, uniqExact(u) AS devs,
          sum(cost_usd) AS cost, sum(total_tokens) AS tokens, countIf(has_error = 1) AS failed,
          max(start_time) AS last_at
        FROM (
          SELECT session_id, ifNull(user_id, '(unknown)') AS u,
            substring(arrayFirst(x -> startsWith(x, 'repo:'), tags), 6) AS repo,
            formatDateTime(toDate(start_time), '%Y-%m-%d') AS day,
            start_time, cost_usd, total_tokens, has_error
          FROM (
            SELECT trace_id, anyLast(session_id) AS session_id, anyLast(user_id) AS user_id,
              groupUniqArrayArray(tags) AS tags, min(start_time) AS start_time,
              max(has_error) AS has_error, sum(total_tokens) AS total_tokens,
              sum(cost_usd) AS cost_usd
            FROM traces
            WHERE project_id = {projectId:String} AND trace_id IN (${ids.q})
            GROUP BY trace_id
          )
        )
        GROUP BY GROUPING SETS ((), (u), (repo), (day))
        HAVING NOT (gid = 5 AND repo = '')`),
      json<S>(`
        SELECT kind AS g, k, count() AS n,
          sum(if(kind = 'wait', toFloat64(ifNull(dur, 0)), toFloat64(c))) AS v, countIf(dec = 'reject') AS x
        FROM (
          SELECT multiIf(type = 'llm' AND model IS NOT NULL, 'model',
              name = 'claude_code.tool.blocked_on_user', 'wait', '') AS kind,
            if(kind = 'model', assumeNotNull(model), '') AS k, ifNull(cost_usd, 0) AS c,
            dateDiff('millisecond', start_time, end_time) AS dur,
            if(kind = 'wait', JSONExtractString(ifNull(attributes, '{}'), 'decision'), '') AS dec
          FROM spans FINAL
          WHERE project_id = {projectId:String} AND trace_id IN (${ids.q})
        )
        WHERE kind != ''
        GROUP BY kind, k`),
    ]);
    return codingUsage(groups, spanRows, (v) => fromCh(typeof v === "string" ? v : null));
  }

  async getComponentDays(
    projectId: string,
    components: string[],
    opts: RangeOptions,
  ): Promise<ComponentDay[]> {
    const list = components.slice(0, 50);
    if (list.length === 0) return [];
    const runs = this.runFilter(opts, "tid");
    const rows = await this.ch
      .query({
        query: `SELECT comp AS component, formatDateTime(toDate(st), '%Y-%m-%d') AS day,
            count() AS n, countIf(err = 1) AS errors
          FROM (${componentSpans(`component IN {components:Array(String)} AND ${WINDOW}`, WINDOW)})
          WHERE st IS NOT NULL ${runs.cond}
          GROUP BY comp, day ORDER BY comp, day`,
        query_params: {
          projectId,
          components: list,
          since: toCh(opts.since),
          until: toCh(opts.until ?? FAR_FUTURE),
          ...runs.params,
        },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{ component: string; day: string; n: string | number; errors: string | number }>(),
      );
    return rows.map((r) => ({
      component: r.component,
      day: r.day,
      calls: Number(r.n),
      errors: Number(r.errors),
    }));
  }

  async getBreakdown(
    projectId: string,
    opts: RangeOptions & { by: "agent" | "model" },
  ): Promise<BreakdownRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 50);
    const { q, params } = this.runs(opts);
    const query =
      opts.by === "agent"
        ? `SELECT ifNull(name, '(unnamed)') AS key, count() AS n, countIf(has_error = 1) AS errors,
             sum(cost_usd) AS cost,
             quantileIf(0.95)(dateDiff('millisecond', start_time, end_time), end_time IS NOT NULL) AS p95
           FROM (${q}) GROUP BY key ORDER BY errors DESC, n DESC LIMIT {limit:UInt32}`
        : `SELECT m AS key, count() AS n, countIf(err = 1) AS errors, sum(c) AS cost,
             quantileIf(0.95)(dur, dur IS NOT NULL) AS p95
           FROM (
             SELECT span_id, any(trace_id) AS tid, anyLast(model) AS m,
               max(toUInt8(ifNull(status = 'error', 0))) AS err, ifNull(anyLast(cost_usd), 0) AS c,
               dateDiff('millisecond', min(start_time), max(end_time)) AS dur
             FROM spans
             WHERE project_id = {projectId:String} AND span_id IN (
               SELECT span_id FROM spans WHERE project_id = {projectId:String} AND type = 'llm'
                 AND start_time >= {since:DateTime64(3)} AND start_time < {until:DateTime64(3)})
             GROUP BY span_id
           )
           WHERE m IS NOT NULL ${opts.env ? `AND tid IN (SELECT trace_id FROM (${q}))` : ""}
           GROUP BY m ORDER BY cost DESC LIMIT {limit:UInt32}`;
    const rows = await this.ch
      .query({ query, query_params: { projectId, ...params, limit }, format: "JSONEachRow" })
      .then((r) =>
        r.json<{
          key: string;
          n: string | number;
          errors: string | number;
          cost: number;
          p95: number | null;
        }>(),
      );
    return rows.map((r) => ({
      key: r.key,
      count: Number(r.n),
      errors: Number(r.errors),
      costUsd: Number(r.cost),
      p95Ms:
        Number(r.n) > 0 && r.p95 != null && !Number.isNaN(Number(r.p95))
          ? Math.round(Number(r.p95))
          : null,
    }));
  }

  async topTracesByCost(projectId: string, opts: RangeOptions): Promise<CostlyTrace[]> {
    const limit = Math.min(Math.max(opts.limit ?? 5, 1), 50);
    const { q, params } = this.runs(opts);
    const rows = await this.ch
      .query({
        query: `SELECT trace_id, name, cost_usd AS cost, has_error, start_time,
                  if(end_time IS NULL, NULL, dateDiff('millisecond', start_time, end_time)) AS dur
                FROM (${q}) WHERE cost_usd > 0 ORDER BY cost_usd DESC LIMIT {limit:UInt32}`,
        query_params: { projectId, ...params, limit },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{
          trace_id: string;
          name: string | null;
          cost: number;
          has_error: number;
          start_time: string | null;
          dur: number | null;
        }>(),
      );
    return rows.map((r) => ({
      traceId: r.trace_id,
      name: r.name,
      costUsd: Number(r.cost),
      durationMs: r.dur == null ? null : Number(r.dur),
      hasError: Number(r.has_error) === 1,
      startTime: r.start_time ? fromCh(r.start_time) : null,
    }));
  }

  async deleteTraces(projectId: string, filter: DeleteFilter, limit = 5000): Promise<string[]> {
    const rs = await this.ch.query({
      query:
        "before" in filter
          ? `SELECT trace_id FROM traces WHERE project_id = {projectId:String}
               GROUP BY trace_id HAVING min(start_time) < {before:DateTime64(3)} LIMIT {limit:UInt32}`
          : `SELECT DISTINCT trace_id FROM spans
               WHERE project_id = {projectId:String} AND user_id = {userId:String} LIMIT {limit:UInt32}`,
      query_params: {
        projectId,
        limit,
        ...("before" in filter ? { before: toCh(filter.before) } : { userId: filter.userId }),
      },
      format: "JSONEachRow",
    });
    const ids = (await rs.json<{ trace_id: string }>()).map((r) => r.trace_id);
    // Lightweight deletes; spans first (traces is fed from spans by a materialized view).
    if (ids.length)
      for (const table of ["spans", "traces"])
        await this.ch.command({
          query: `DELETE FROM ${table} WHERE project_id = {projectId:String} AND trace_id IN {ids:Array(String)}`,
          query_params: { projectId, ids },
        });
    return ids;
  }
}

/**
 * Deletes ClickHouse rows of projects that no longer exist in Postgres
 * (ClickHouse has no foreign keys, so project/org deletion can't cascade).
 * The worker runs this hourly. Returns the purged project ids.
 */
export async function purgeDeletedProjects(
  ch: ClickHouseClient,
  existingProjectIds: () => Promise<string[]>,
): Promise<string[]> {
  const rs = await ch.query({
    query: "SELECT DISTINCT project_id FROM traces",
    format: "JSONEachRow",
  });
  const inCh = (await rs.json<{ project_id: string }>()).map((r) => r.project_id);
  if (inCh.length === 0) return [];
  const keep = new Set(await existingProjectIds());
  const gone = inCh.filter((p) => !keep.has(p));
  for (const table of ["spans", "traces"])
    if (gone.length)
      await ch.command({
        query: `DELETE FROM ${table} WHERE project_id IN {ids:Array(String)}`,
        query_params: { ids: gone },
      });
  return gone;
}
