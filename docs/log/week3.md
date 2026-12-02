# Week 3 — Scale: queue + ClickHouse + overview

**Goal:** the dashboard stays fast while a load test runs; charts update.

## Done

- [x] **Queue:** ingest validates → enqueues to BullMQ → `202` (or `503 {retry:true}` if Redis is down). `apps/worker` consumes it.
- [x] **Worker micro-batching:** jobs are buffered (5,000 events or 50 ms) and written as one insert per project. One write per job capped the worker at ~6k spans/s on Postgres. Postgres writes are chunked at 1,000 rows (bind-parameter limit). Jobs for deleted projects fail permanently instead of retrying.
- [x] **ClickHouse span store** (`packages/db/src/clickhouse/`):
  - `spans`: `AggregatingMergeTree`, every column `anyLast(Nullable)`, so start/end rows merge like the Postgres `coalesce` upsert
  - `traces`: one row per trace, filled by a materialized view, for list/filters/facets/charts
  - `ClickHouseSpanStore` passes the **same 60-test suite** as `PostgresSpanStore` (every SpanStore test runs against both)
  - `createSpanStore()`: ClickHouse when `CLICKHOUSE_URL` is set, else Postgres; web and worker both use it
  - Deleted projects' rows are purged hourly by the worker (ClickHouse has no foreign keys)
  - `pnpm db:migrate` also migrates ClickHouse; `pnpm db:backfill-clickhouse` copies older Postgres spans (done for the local data: 88 spans)
- [x] **Project overview page** (`/overview`, first item in the nav and `⌘K`):
  - Tiles: traces, error rate, p50, p95, cost, tokens. Every number links to the traces behind it (error rate → `status=error`, p95 → "slowest 5%")
  - Charts: traces (OK vs failed, stacked), duration (p95 / p50), cost, tokens; 1h / 24h / 7d / 30d; refreshes every 10 s
  - Charts are a 2 KB dependency-free component (SVG + HTML labels), not uPlot: same job, zero extra download, server-rendered so nothing jumps. Hover or focus + `←`/`→` shows values.
- [x] `SpanStore` interface now covers everything the dashboard calls (`listTraces` with filters, `getTraceFacets`, `getOverview`)
- [x] Benchmarks: `pnpm bench:ingest`, `pnpm bench:read` (throwaway data, deleted afterwards)
- [x] README.md + `docs/guide/` (architecture, SDK, ingest API, dashboard, testing)
- [x] 120 unit tests + 6 browser tests

## Measured (laptop, ClickHouse, `pnpm dev` running)

| Check                                  | Result               | Budget          |
| -------------------------------------- | -------------------- | --------------- |
| Ingest p99 at a steady 2,000 spans/s   | 7–11 ms              | < 20 ms ✓       |
| Ingest accepted at saturation          | 55k spans/s          | ≥ 1k spans/s ✓  |
| Worker → ClickHouse                    | ~24k spans/s         | (Postgres ~8k)  |
| Trace list, 1M spans (newest / page 20)| 53 / 56 ms           | < 200 ms ✓      |
| Filtered list (errors + model + 24h)   | 42 ms                | < 200 ms ✓      |
| Search                                 | 32 ms                | < 200 ms ✓      |
| Overview 24h / 30d                     | 57 / 63 ms           | < 200 ms ✓      |
| Trace detail                           | 14 ms                | < 200 ms ✓      |
| First-load JS (overview/traces)        | 141 KB gz            | < 150 KB ✓      |

The first version of the ClickHouse list query took 235 ms at 1M spans: it aggregated every trace before picking 50. Now it finds the page's ids from root rows first, then loads details for those 50 only.

## Known gaps

- Trace-list token/cost totals in ClickHouse are sums, so a batch delivered twice counts twice there (trace detail is exact).
- Search in ClickHouse covers the root span name and the first 500 characters of its input.
- The trace tree isn't virtualized yet; very large traces (10k spans) are untested.
