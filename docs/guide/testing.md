# Testing

Three layers: Vitest unit/integration tests (`pnpm check`), a Playwright suite for the critical dashboard flows (`pnpm e2e`), and an ingest load test (`pnpm bench:ingest`).

## `pnpm check`

Runs, in order:

1. `pnpm lint`: `biome check .` (lint + formatting + import order). Fix most problems with `pnpm format`.
2. `pnpm typecheck`: `tsc` in every package (via Turborepo).
3. `pnpm test`: `vitest run` in every package that has a `test` script (via Turborepo).

Run it before every commit. It needs local infra (`pnpm infra:up`) because the `packages/db` tests use a real Postgres and ClickHouse (every `SpanStore` test runs against both stores).

Useful variations:

```bash
pnpm --filter @agentscope/schema test          # one package
pnpm --filter @agentscope/ingest exec vitest   # watch mode for one package
```

## Unit and integration tests

Tests sit next to the code as `*.test.ts`.

| Package / app      | Files                                                                                                                | Covers                                                                                                                                                                    | Needs infra |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `packages/schema`  | `src/span.test.ts`                                                                                                   | event and batch validation, limits, defaults                                                                                                                              | no          |
| `packages/pricing` | `src/cost.test.ts`                                                                                                   | price lookup, model id normalisation, cache pricing, unknown models                                                                                                       | no          |
| `packages/sdk-ts`  | `src/client.test.ts`                                                                                                 | nesting, concurrency, errors, batching, queue cap, `wrapAnthropic`, sampling, redaction, error capture. Every batch the SDK sends is validated against the server schema. | no          |
| `apps/ingest`      | `src/app.test.ts`                                                                                                    | `/health` 200/503, `/v1/ingest` 202/400/401/413/503, bearer parsing. Uses injected fakes (`createApp(deps)`).                                                             | no          |
| `apps/worker`      | `src/process.test.ts`, `src/replay.test.ts`                                                                          | micro-batching: one write per project, flush when full, only failed jobs fail; replay job writes a closed trace, missing key/non-LLM errors                               | no          |
| `apps/web`         | `lib/filters.test.ts`, `lib/overview.test.ts`, `lib/compare.test.ts`, `palette/commands.test.ts`                     | URL filter parsing, overview ranges, replay/original alignment, palette ranking                                                                                           | no          |
| `packages/replay`  | `src/index.test.ts`                                                                                                  | tool-result recording, edits, completed/diverged/max_turns/error                                                                                                          | no          |
| `packages/db`      | `src/merge.test.ts`                                                                                                  | start/end merging, truncation, cost on write                                                                                                                              | no          |
| `packages/db`      | `src/api-keys.test.ts`, `span-store.test.ts`, `trace-filters.test.ts`, `workspaces.test.ts`, `provider-keys.test.ts` | key resolver and cache, span writes/reads, trace filters, overview, workspace provisioning and project isolation, provider-key encryption                                 | **yes**     |

### The `agentscope_test` database

The `packages/db` tests never touch your dev data. Vitest's global setup (`packages/db/test/global-setup.ts`):

1. connects to the local Postgres (`postgres://agentscope:agentscope@localhost:5433/agentscope_test` by default; override with `TEST_DATABASE_URL`),
2. creates the `agentscope_test` database if it doesn't exist,
3. runs all migrations on it.

Each test run creates fresh projects, so nothing needs truncating. If Postgres isn't reachable you get "Postgres not reachable for tests — run `pnpm infra:up`".

## Browser tests: `pnpm e2e`

Playwright tests in `e2e/tests/`, configured in `e2e/playwright.config.ts`. Only critical flows are covered:

| Test (file)                                                                                         | Checks                                                                                       |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| signed-out visitors are sent to login (`auth.spec.ts`)                                              | protected pages redirect                                                                     |
| sign up, sign out, wrong password, sign back in (`auth.spec.ts`)                                    | the login form end to end                                                                    |
| create key → ingest → find the trace → inspect the failing step → revoke key (`trace-flow.spec.ts`) | the full product loop, including that a revoked key gets 401 quickly                         |
| projects are isolated and the ⌘K palette switches between them (`trace-flow.spec.ts`)               | project scoping and switching                                                                |
| ⌘K palette: filter preset, free-text search, Esc (`trace-flow.spec.ts`)                             | palette behaviour                                                                            |
| replay from an LLM step with an edited prompt, then compare (`replay.spec.ts`)                      | provider key → replay dialog → worker → compare page, against a fake streaming Anthropic API |

How it runs:

- Against `http://localhost:3000` (override with `E2E_BASE_URL`). If `pnpm dev` isn't running, Playwright starts it (up to 120 s) and reuses it if it is.
- One worker, tests in sequence, 45 s timeout per test. Traces are kept for failed tests.
- Uses Google Chrome if installed at `/usr/bin/google-chrome` or the standard macOS path; otherwise Playwright's own Chromium (install with `pnpm --filter @agentscope/e2e exec playwright install chromium`).
- Reads `../.env` for `DATABASE_URL`. Test users are named `e2e-*@agentscope.local`; global teardown (`e2e/teardown.ts`) deletes them and the workspaces they own.

Needs infra up (`pnpm infra:up`). `pnpm e2e` is not part of `pnpm check`.

## Load test: `pnpm bench:ingest`

`bench/ingest.ts` measures ingest against the budgets in `docs/PLAN.md` §10: p99 < 20 ms and at least 1,000 spans/sec.

**Before running:** `pnpm dev` must be running (ingest **and** worker). The script reads `.env` for `DATABASE_URL` and `REDIS_URL`.

**What it does:**

1. Creates a throwaway `Bench` org, project and API key (deleted at the end, with all its spans, even if the run fails).
2. Warm-up: 2 s, 4 connections (not counted).
3. **Steady phase:** 10 s at a fixed rate of `RATE` spans/sec over 4 connections. This is the latency measurement.
4. **Max phase:** `DURATION` seconds with `CONNECTIONS` connections, as fast as possible. This is the throughput measurement.
5. Waits (up to 5 minutes) for the BullMQ queue to drain, then counts stored rows.

Each request is one realistic trace: a root `agent` span plus `llm` and `tool` children, with a start and an end event per span and small payloads.

**Settings** (environment variables):

| Variable              | Default                 | Meaning                                                                            |
| --------------------- | ----------------------- | ---------------------------------------------------------------------------------- |
| `RATE`                | `2000`                  | spans/sec in the steady phase                                                      |
| `DURATION`            | `15`                    | seconds of the max phase                                                           |
| `CONNECTIONS`         | `20`                    | concurrent connections in the max phase                                            |
| `SPANS_PER_REQUEST`   | `50`                    | spans per request (2 events each; keep it ≤ 250 to stay under the 500-event limit) |
| `AGENTSCOPE_ENDPOINT` | `http://localhost:4000` | ingest URL                                                                         |

```bash
pnpm bench:ingest
RATE=5000 CONNECTIONS=50 pnpm bench:ingest
```

**Reading the output:**

| Line                          | Meaning                                                                                                                                                                                                       | Budget            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `steady N spans/s: p50 / p99` | request latency at a realistic fixed load. **This is the number the 20 ms budget applies to.**                                                                                                                | p99 < 20 ms       |
| `max (N conns): p50 / p99`    | latency when ingest is saturated; expected to be higher (requests queue up)                                                                                                                                   | informational     |
| `max accepted spans/sec`      | spans accepted with 2xx per second during the max phase                                                                                                                                                       | ≥ 1,000           |
| `non-2xx responses`           | any 4xx/5xx in steady or max phase (e.g. 503 if Redis struggled)                                                                                                                                              | must be 0         |
| `worker caught up after`      | time from the end of the max phase until the queue was empty                                                                                                                                                  | informational     |
| `stored / accepted`           | span rows in the bench project vs spans accepted in steady + max. Stored also includes warm-up spans, so it is normally a little higher. Lower means the worker lost data or hadn't finished within 5 minutes | stored ≥ accepted |
| `end-to-end spans/sec`        | max-phase spans divided by (max phase + drain time): the rate the whole pipeline sustains                                                                                                                     | informational     |

The run ends with `✓ within budget` (exit code 0) when steady p99 < 20 ms, max accepted ≥ 1,000 spans/sec, stored ≥ accepted and there were no non-2xx responses; otherwise `✗ over budget` (exit code 1).

If `worker caught up after` is large or `end-to-end spans/sec` is far below `max accepted spans/sec`, the worker is the bottleneck, not ingest. Try a higher `WORKER_CONCURRENCY` for the worker, and check the worker's 10-second summary lines (`max lag ... ms`).
