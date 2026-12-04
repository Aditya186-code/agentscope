/**
 * ClickHouse DDL. Applied in order by `migrateClickHouse` (idempotent).
 *
 * Why AggregatingMergeTree + anyLast: a span arrives as a start row and an end
 * row, often in different batches. Every non-key column is
 * SimpleAggregateFunction(anyLast, Nullable(T)) and anyLast skips NULLs, so
 * background merges collapse the two rows into one (same effect as the
 * Postgres `coalesce` upsert). Reads still GROUP BY span_id, because merges
 * happen eventually, not immediately.
 *
 * `traces` is filled by a materialized view on every insert into `spans`: one
 * small row per trace for the list page, filters, and overview charts.
 * Caveat: tokens/cost there are sums, so a batch delivered twice counts twice
 * in totals (the trace detail page reads `spans` and is always exact).
 */
const S = (fn: string, type: string) => `SimpleAggregateFunction(${fn}, ${type})`;
const last = (type: string) => S("anyLast", `Nullable(${type})`);
const TS = "DateTime64(3, 'UTC')";

export const CLICKHOUSE_MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS spans (
    project_id LowCardinality(String),
    trace_id String,
    span_id String,
    parent_id ${last("String")},
    name ${last("String")},
    type ${last("String")},
    status ${last("String")},
    error_message ${last("String")},
    start_time ${last(TS)},
    end_time ${last(TS)},
    input ${last("String")} CODEC(ZSTD(3)),
    input_preview ${last("String")},
    output ${last("String")} CODEC(ZSTD(3)),
    model ${last("String")},
    provider ${last("String")},
    prompt_tokens ${last("UInt32")},
    completion_tokens ${last("UInt32")},
    cache_read_tokens ${last("UInt32")},
    cache_write_tokens ${last("UInt32")},
    cost_usd ${last("Float64")},
    session_id ${last("String")},
    user_id ${last("String")},
    tags ${S("groupUniqArrayArray", "Array(String)")},
    attributes ${last("String")},
    created_at ${S("min", TS)}
  ) ENGINE = AggregatingMergeTree
  ORDER BY (project_id, trace_id, span_id)`,

  `CREATE TABLE IF NOT EXISTS traces (
    project_id LowCardinality(String),
    trace_id String,
    root_span_id ${last("String")},
    name ${last("String")},
    input_preview ${last("String")},
    start_time ${S("min", `Nullable(${TS})`)},
    end_time ${S("max", `Nullable(${TS})`)},
    user_id ${last("String")},
    session_id ${last("String")},
    tags ${S("groupUniqArrayArray", "Array(String)")},
    models ${S("groupUniqArrayArray", "Array(String)")},
    has_error ${S("max", "UInt8")},
    span_ids AggregateFunction(uniqExact, String),
    total_tokens ${S("sum", "UInt64")},
    cost_usd ${S("sum", "Float64")}
  ) ENGINE = AggregatingMergeTree
  ORDER BY (project_id, trace_id)`,

  `CREATE MATERIALIZED VIEW IF NOT EXISTS traces_mv TO traces AS
  SELECT
    project_id,
    trace_id,
    if(is_root, span_id, NULL) AS root_span_id,
    if(is_root, name, NULL) AS name,
    if(is_root, input_preview, NULL) AS input_preview,
    if(is_root, start_time, NULL) AS start_time,
    end_time,
    if(is_root, user_id, NULL) AS user_id,
    if(is_root, session_id, NULL) AS session_id,
    if(is_root, tags, []) AS tags,
    if(model IS NULL, [], [assumeNotNull(model)]) AS models,
    toUInt8(ifNull(status = 'error', 0)) AS has_error,
    arrayReduce('uniqExactState', [span_id]) AS span_ids,
    toUInt64(ifNull(prompt_tokens, 0) + ifNull(completion_tokens, 0)
      + ifNull(cache_read_tokens, 0) + ifNull(cache_write_tokens, 0)) AS total_tokens,
    ifNull(cost_usd, 0) AS cost_usd
  FROM (SELECT *, parent_id IS NULL AND start_time IS NOT NULL AS is_root FROM spans)`,

  // Skill / sub-agent / MCP server / tool (components.ts). Old rows stay NULL.
  `ALTER TABLE spans ADD COLUMN IF NOT EXISTS component ${last("String")}`,
];
