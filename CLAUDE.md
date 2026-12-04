# AgentScope

Observability + evals for AI agents ("Sentry for agents"). Full plan: `docs/PLAN.md`. Weekly tasks and current focus: `ROADMAP.md` — read it at the start of every session and tick off tasks when done.

## Context for Claude (save tokens)

- Read `docs/context/INDEX.md` (code map + "where to change X") before opening source; `docs/context/decisions.md` before re-deriving a design; `docs/context/PLAN-summary.md` instead of the full plan. Tips: `docs/context/token-tips.md`.
- Targeted reads: `git grep -n` (plain `grep -r` hits `.next`), then `sed -n a,bp` / Read with offset+limit. Never read `pnpm-lock.yaml`, drizzle `meta/` snapshots, `.next`, `node_modules`.
- When you add/move a module or make a non-obvious decision, update INDEX.md / decisions.md in the same change (one line each).

## Stack

pnpm workspaces + Turborepo · TypeScript everywhere · Next.js 16 + Tailwind 4 (apps/web; reads via `SpanStore`; Better Auth email/password login) · Hono (apps/ingest) · BullMQ worker (apps/worker) · Postgres + Drizzle · ClickHouse for spans (`createSpanStore()`: ClickHouse when `CLICKHOUSE_URL` is set, else Postgres) · Redis · Zod schemas in packages/schema · Vitest.

## Conventions

- Shared types come from `packages/schema` (Zod). Never redefine span/trace types elsewhere.
- Span storage goes through the `SpanStore` interface in `packages/db`; no direct span SQL in apps.
- The SDK must never throw into user code and must never block it: catch, log once, drop.
- Ingest endpoints validate, enqueue, return 202. Heavy work belongs in the worker.
- API keys stored only as hashes; provider keys encrypted at rest.
- Dashboard auth: pages call `requireContext()` (redirects to /login), API routes call `getContext()` (null → 401). Always scope queries by `ctx.project.projectId`. Mutations are server actions in `app/(app)/actions.ts` and re-check the session; the selected project lives in the `as_project` cookie and is validated against memberships.
- Each feature lands with tests (Vitest for logic, Playwright only for critical UI flows).
- Keep the scope to the current ROADMAP week; put new ideas under "Later" in ROADMAP.md instead of building them.

## Speed & UI (non-negotiable)

Follow the budgets and UI rules in `docs/PLAN.md` §10. Ingest p99 < 20 ms, SDK never on the hot path, initial JS < 150 KB/page, virtualize long lists, keyboard-first UI. Charts: the dependency-free `TimeChart` (`app/(app)/overview/time-chart.tsx`); reach for uPlot only if a chart needs zoom/huge series. Check a dependency's size before adding it. Prefer the simplest solution that meets the budget; don't over-engineer.

Pages ship 133–141 KB gz today (React + Next runtime is ~125 KB of that), so there's little headroom: anything that isn't needed for first paint loads via `next/dynamic` (like the `⌘K` palette). Don't import `better-auth/react` in the browser; use `lib/auth-client.ts`. When measuring, skip the `noModule` polyfill chunk, because modern browsers never download it.

## Commands

- `pnpm run bootstrap` — first run / after reset: infra up + migrate + seed (note: `pnpm setup` is a pnpm builtin — never use it)
- `pnpm infra:up` / `pnpm infra:down` / `pnpm infra:reset` — local Postgres (:5433) + Redis (:6380) + ClickHouse (:8124)
- `pnpm db:generate` — after editing `packages/db/src/schema.ts`, create a migration; then `pnpm db:migrate`
- `pnpm db:studio` — browse the database
- `pnpm db:backfill-clickhouse` — one-time copy of spans recorded in Postgres into ClickHouse
- `pnpm bench:ingest` — ingest load test (needs `pnpm dev`; uses and deletes a throwaway org)
- `pnpm bench:read` — dashboard queries on 1M spans (budget < 200 ms each)
- `pnpm db:create-key [projectSlug] [name]` — create an ingest API key (printed once)
- `pnpm dev` — ingest API on :4000 + worker + dashboard on http://localhost:3000
- `pnpm example` — run the traced Claude support agent (mock Claude unless `ANTHROPIC_API_KEY` is set)
- `pnpm example:shop` — Trailhead Gear demo app on :3200 (Claude assistant + OpenAI expert; mocks without keys); `pnpm example:shop:eval`
- `pnpm agentscope eval run --dataset <name> --entry <file> [--baseline main --fail-on "score<-0.05"]` — the eval CLI (docs/guide/ci.md)
- `pnpm example:eval --dataset <name> [--name "prompt v2"]` — the CLI on the example agent (`SUPPORT_SYSTEM_PROMPT` overrides its prompt)
- `pnpm check` — lint + typecheck + tests (needs infra up: db tests use the `agentscope_test` database)
- `pnpm format` — auto-fix formatting and imports
- `pnpm e2e` — Playwright suite for critical flows (`e2e/`; reuses or starts `pnpm dev`; deletes its e2e-* users)
- `scripts/public-up.sh` / `scripts/public-down.sh` — put the prod stack online via Cloudflare Tunnel at agentscope.aditya-khanal.com.np, or take it down (secrets in `~/.agentscope-public/`, see docs/guide/deploy.md)
- `curl localhost:4000/health` — confirms ingest + Postgres + Redis are up
- Ingest needs `Authorization: Bearer $AGENTSCOPE_API_KEY` (key lives in `.env`)

Local setup and tooling: `docs/SETUP.md`.
