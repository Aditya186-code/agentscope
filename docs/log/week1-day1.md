# Week 1 · Day 1 — Foundations

**Goal:** a working monorepo where shared schemas, an API, and local infra run and are tested.

## Done

- [x] pnpm + Turborepo monorepo (`apps/*`, `packages/*`), strict TS base config
- [x] Biome for lint + format, Vitest for tests, `pnpm check` runs all of it
- [x] `docker-compose.yml`: Postgres 17 (:5433) + Redis 7 (:6380) with healthchecks
- [x] `packages/schema`: Zod schemas for `span-start` / `span-end` events and the ingest batch (limits: 500 events, token counts ≥ 0, ISO timestamps)
- [x] `apps/ingest` (Hono): `GET /health` (checks Postgres + Redis), `POST /v1/ingest` (validates, returns 202/400)
- [x] 10 tests passing; manual smoke test passed (health 200, valid 202, invalid 400, Redis down → 503, recovers → 200)
- [x] Speed budgets and UI principles added to `docs/PLAN.md` §10

## Decisions

- **Biome instead of ESLint + Prettier** — one tool, ~10–20× faster.
- **Internal packages export TS source** (`"exports": "./src/index.ts"`) — no build step in dev.
- **App is a factory (`createApp(deps)`)** — tests inject fake health checks; no infra needed for unit tests.
- **SDK generates span IDs** — ingest can be idempotent on retries.

## Week 1 plan (remaining)

| Day | Work                                                                                                                                | Done when                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 2   | `packages/db`: Drizzle schema (orgs, projects, api_keys, spans), migrations, `SpanStore` + `PostgresSpanStore`; ingest writes spans | `curl` a batch → rows in `spans`         |
| 3   | API-key auth on ingest (hashed keys, seed script); `packages/pricing` + cost calc                                                   | wrong key → 401; spans have `cost_usd`   |
| 4   | `packages/sdk-ts`: `trace()`, `span()`, AsyncLocalStorage, background batching, `flush()`                                           | SDK test sends a nested trace end to end |
| 5   | `wrapAnthropic()`, `examples/support-agent` with tools; first `autocannon` baseline in `bench/`                                     | Week 1 demo works; ingest p99 recorded   |

## Next session prompt

> Read ROADMAP.md and docs/log/week1-day1.md. Do Day 2.
