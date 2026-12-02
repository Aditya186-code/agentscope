# Architecture

How a span gets from an agent to the dashboard, and why each piece exists.

## Data flow

```
 your agent process                       apps/ingest (Hono, :4000)
 ┌──────────────────────┐   HTTP POST     ┌──────────────────────────────────────┐
 │ @agentscope/sdk      │  /v1/ingest     │ 1. body limit (5 MB)          → 413  │
 │  trace()/span()      │ ──────────────▶ │ 2. API key → project (cache)  → 401  │
 │  wrapAnthropic()     │  batches of     │ 3. Zod validate batch         → 400  │
 │  in-memory queue,    │  ≤100 events    │ 4. enqueue job to BullMQ      → 503  │
 │  flush every 1 s     │ ◀────────────── │ 5. 202 {"accepted": n}               │
 └──────────────────────┘      202        └──────────────┬───────────────────────┘
                                                         │ job = { projectId, events, receivedAt }
                                       revocations       ▼
 apps/web ── publish key id ──▶ Redis ◀──────── Redis (:6380) queue "ingest"
    ▲         (pub/sub)           │                      │
    │                             └─▶ ingest evicts      ▼
    │                                 cached key   apps/worker (BullMQ, concurrency 64)
    │                                              ┌──────────────────────────────────────┐
    │                                              │ micro-batch: flush at 5,000 events   │
    │                                              │ or 50 ms; one write per project      │
    │                                              │ SpanStore.writeEvents()              │
    │                                              │  merge start+end, truncate payloads, │
    │                                              │  compute cost, upsert in chunks      │
    │                                              └──────────────┬───────────────────────┘
    │                                                             ▼
    │   reads via store (server components)       ClickHouse (:8124)  spans + traces rollup
    └──────────────────────────────────────────── Postgres (:5433)    orgs, projects, api_keys,
                                                                      users, sessions, memberships
                                                  (SPAN_STORE=postgres keeps spans in Postgres)
```

## The pieces

### SDK (`packages/sdk-ts`)

Runs inside the user's process, so it must never slow it down or crash it. Span events go into an in-memory queue and are sent in the background (every 1 s or every 100 events). No network call happens on the code path being traced. Parent/child links come from `AsyncLocalStorage`, so users don't pass span ids around. Span ids are generated client-side, which makes retries safe. See [sdk.md](sdk.md).

### Ingest (`apps/ingest`)

A small Hono server whose only job is to accept data quickly and safely:

1. **Body limit.** Requests over 5 MB are rejected with 413 before anything else runs.
2. **Auth.** `Authorization: Bearer as_live_...` is resolved to a project id by `ApiKeyResolver` (`packages/db/src/api-keys.ts`):
   - Keys are stored only as SHA-256 hashes. Malformed keys are rejected before hashing.
   - Lookups are cached in memory: valid keys for 60 s, unknown keys for 5 s, at most 10,000 entries. The hot path normally does no database query.
   - `last_used_at` is written in the background, at most once a minute per key.
   - **Revocation is instant:** when a key is revoked in the dashboard, the web app publishes the key id on the Redis channel `agentscope:api-key-revoked`; ingest subscribes and evicts the cached entry. If that message is lost, the 60 s cache TTL is the upper bound.
3. **Validation.** The body must match `IngestBatch` from `packages/schema` (1–500 events).
4. **Enqueue.** The validated batch becomes one BullMQ job `{ projectId, events, receivedAt }` on the `ingest` queue. The Redis connection fails fast (no offline queue), so if Redis is down ingest answers 503 instead of hanging.
5. **202.** No database write happens in the request.

The app is built by a factory (`createApp(deps)`), so tests inject fake auth, health checks and enqueue functions. Contract details: [ingest-api.md](ingest-api.md).

### Queue (`packages/queue`) and worker (`apps/worker`)

The queue moves the database write off the request path. Before week 3, ingest wrote spans inline and p99 was 36–39 ms for 100-span batches (see `docs/log/week1-day2.md`, `week1-day3.md`), above the 20 ms budget.

- **Job options:** up to 8 attempts with exponential backoff starting at 500 ms; the last 1,000 completed and 10,000 failed jobs are kept.
- **Micro-batching:** the worker runs with high concurrency (`WORKER_CONCURRENCY`, default 64). Jobs wait in a shared buffer that flushes at 5,000 events or 50 ms after the first job, whichever comes first, and becomes one `writeEvents` call per project. Each job's promise settles when its write does, so BullMQ retries exactly the jobs whose write failed. (One write per small job capped the worker at about 6k spans/sec.)
- **Unrecoverable jobs:** if the project was deleted after the batch was accepted (foreign-key violation), the job fails without retries.
- **Logging:** one summary line per 10 s of activity (batches, spans stored, max lag from ingest to storage).

### Replay (`packages/replay`, worker queue `replay`)

The dashboard's `startReplayAction` checks the span is a replayable LLM call and enqueues `{projectId, traceId, spanId, edits, replayTraceId}` on the `replay` queue (1 attempt, job id = replay trace id). The worker (concurrency 4) loads the original trace, builds a map of recorded tool results keyed by tool name + stable-stringified arguments (from tool_use/tool_result pairs in the recorded LLM requests, tool spans as fallback), applies the edits and runs the loop in `runReplay()` with the project's decrypted Anthropic key. Each model call and tool call is written as a span of a new trace (tag `replay`, root attributes `replayOf`/`replayFrom`); the root's output is `{status, reason, output}`. The root is always closed, even if the job crashes.

### Evals (`packages/evals`, worker queue `experiments`)

Experiments run where the agent runs (the user's machine or CI). `packages/evals` holds the scorers, `runExperiment` (bounded concurrency, errors recorded per item), `summarize` and `compareExperiments`. The runner uploads `ExperimentUpload` (Zod, `packages/schema/src/eval.ts`) to `POST /v1/experiments`; ingest validates and enqueues (job id = experiment id, so retries don't duplicate) and returns 202. The worker computes the summary and saves the experiment and its results in one Postgres transaction. Datasets, items, experiments and results are relational and small, so they live in Postgres (`packages/db/src/evals.ts`).

### Storage (`packages/db`)

All span reads and writes go through the `SpanStore` interface so the span backend can change. Today the only implementation is `PostgresSpanStore`:

- **Merge:** start and end events for the same span id are merged in memory into one row (Postgres can't upsert the same row twice in one statement), then written with `INSERT ... ON CONFLICT (project_id, id) DO UPDATE SET col = coalesce(new, old)` in chunks of 1,000 rows. An end event that arrives before its start still works, and resending an event is harmless.
- **Truncation:** an input or output whose JSON is longer than 256 K characters is replaced by `{ "_truncated": true, "originalChars": n, "preview": "<first 4 K chars>" }`.
- **Cost:** when a span has a model and token usage in the same batch, `packages/pricing` computes `cost_usd`. Unknown models get no cost.
- **Indexes:** primary key `(project_id, id)`, an index on `(project_id, trace_id)`, and a partial index on root spans by start time for the trace list. The list uses cursor pagination, never `OFFSET`.

Metadata (orgs, projects, API keys, users, sessions, memberships) is relational and stays in Postgres.

**ClickHouse (default when `CLICKHOUSE_URL` is set).** `createSpanStore()` picks the store; web and worker both call it, so they always agree. Set `SPAN_STORE=postgres` to keep everything in Postgres.

- **`spans`**: `AggregatingMergeTree` ordered by `(project_id, trace_id, span_id)`. Every non-key column is `SimpleAggregateFunction(anyLast, Nullable(T))`; `anyLast` skips NULLs, so the start row and end row of a span collapse into one during background merges (the ClickHouse version of the Postgres `coalesce` upsert). Reads `GROUP BY span_id` because merges are eventual.
- **`traces`**: filled by the `traces_mv` materialized view on every insert. One small row per trace (root name, input preview, start/end, models, tags, error flag, span count, token and cost sums) for the list, filters, facets and overview charts.
- **Caveat:** token and cost totals in `traces` are sums, so a batch delivered twice counts twice in list totals. The trace detail page reads `spans` and is always exact.
- **Deletes:** ClickHouse has no foreign keys. The worker purges rows of deleted projects hourly (`purgeDeletedProjects`).
- **Migrations:** `pnpm db:migrate` applies the Postgres migrations, then the ClickHouse DDL in `packages/db/src/clickhouse/schema.ts` (idempotent). `pnpm db:backfill-clickhouse` copies spans recorded in Postgres before ClickHouse was turned on (run once).

Measured on a laptop (`pnpm bench:ingest`): ingest p99 7–11 ms at 2,000 spans/s, 55k spans/s accepted at saturation; the worker stores ~24k spans/s in ClickHouse versus ~8k/s in Postgres.

### Dashboard (`apps/web`)

Next.js 16 App Router. Pages are server components that call `requireContext()` (redirect to `/login` if signed out) and read spans through the store in `lib/server.ts`, always scoped by the current project id. Client JavaScript is only used for interactive parts (filters, keyboard navigation, the span inspector). Span payloads (input/output) are not loaded with the trace; the inspector fetches them from `/api/traces/:traceId/spans/:spanId` when a span is selected. Mutations (create/revoke key, create/switch project) are server actions in `app/(app)/actions.ts` that re-check the session. See [dashboard.md](dashboard.md).

## Performance budgets

From `docs/PLAN.md` §10. If a feature can't meet a budget, the scope is cut, not the budget.

| Area                      | Budget                                                            | How the design meets it                                                      |
| ------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| SDK overhead in user code | < 0.1 ms per span, zero network on the hot path                   | in-memory queue, background flush, unref'd timer                             |
| Ingest `POST /v1/ingest`  | p99 < 20 ms (validate → enqueue → 202), 1k+ spans/sec on a laptop | key cache, no DB write in the request, BullMQ enqueue only                   |
| Dashboard pages (server)  | < 200 ms to first byte on 1M spans                                | indexed queries, cursor pagination, payloads loaded lazily                   |
| Trace viewer              | opens a 10k-span trace in < 300 ms, scrolls at 60 fps             | spans loaded without payloads; virtualization not built yet                  |
| Initial JS per page       | < 150 KB gzipped                                                  | server components; `⌘K` palette loaded with `next/dynamic`; tiny auth client |
| Any user action           | visible response < 100 ms                                         | client-side keyboard navigation, URL updates without full reloads            |

Measured so far: first-load JS 133–141 KB gz per page (React + Next runtime is about 125 KB of that), server response 17–29 ms for `/traces` and trace detail on local data. Run `pnpm bench:ingest` to measure ingest against the budget (see [testing.md](testing.md)).

## Local infrastructure

`docker-compose.yml` runs Postgres 17 on `127.0.0.1:5433`, Redis 7 on `127.0.0.1:6380` and ClickHouse 25.8 on `127.0.0.1:8124` (non-default ports to avoid clashing with local installs). `pnpm dev` runs the `dev` script of every package through Turborepo: ingest, worker and dashboard. Without the worker, ingest still answers 202 but spans stay in the queue.
