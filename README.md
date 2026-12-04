# AgentScope

AgentScope is observability for AI agents: a "Sentry for agents". A small TypeScript SDK records every step of an agent run (the agent itself, each LLM call, each tool call, token usage and dollar cost) and sends it in the background to an ingest API. A Next.js dashboard shows each run as a tree and a timeline, so you can see why a run failed, looped or cost too much. It also replays any LLM step with edits, runs evals on datasets, gates pull requests in CI and sends alerts (see [ROADMAP.md](ROADMAP.md)).

**Status:** weeks 1–8 are done: it's deploy-ready (Docker / Fly, see [deploy guide](docs/guide/deploy.md)), with a landing page, docs at `/docs` and first-run onboarding.

## What works today

- **TypeScript SDK** (`@agentscope/sdk`): `trace()` / `span()` with automatic parent/child linking, background batching, `wrapAnthropic()` for Claude calls, redaction, per-trace sampling, error type + stack frames. Never throws into your code.
- **Ingest API** (Hono): `POST /v1/ingest` with hashed API keys, validation, enqueue to Redis (BullMQ), `202 Accepted`. Idempotent by span id.
- **Worker** (BullMQ): micro-batches queued events into large writes, computes cost per LLM span.
- **Storage**: spans in ClickHouse (or Postgres with `SPAN_STORE=postgres`); every dashboard query < 70 ms on 1M spans.
- **Dashboard**: email/password login (GitHub optional), project overview (traces, error rate, p50/p95, cost, tokens over time), traces list with filters kept in the URL, trace detail with span tree, waterfall and inspector, API key management, project switcher, `⌘K` palette, keyboard navigation.
- **Replay & diff**: on any LLM step, edit the system prompt / model / max tokens and re-run the agent from there. Tool calls reuse the results recorded in the original run; a call the original never made stops the replay as "diverged". Results open side by side with token, cost and duration deltas. Needs an Anthropic key per project (Settings → Model provider, encrypted at rest).
- **Datasets & experiments**: "+ Dataset" on any span saves it as a test case; datasets support add/edit, JSONL import/export. Experiments (uploaded by `pnpm example:eval`, the CLI from week 6, or `POST /v1/experiments`) are scored with exact / contains / regex / JSON schema / numeric / LLM-judge scorers, and any two can be compared item by item with regressions highlighted.
- **CLI & CI**: `agentscope eval run` runs your agent over a dataset, uploads the experiment, compares with the baseline branch and fails on rules like `score<-0.05,cost>+20%`; a GitHub Action posts one PR comment with the result.
- **Python SDK** (`sdk-python/`, no dependencies): `@scope.trace` / `@scope.span` decorators and context managers, `wrap_anthropic`, `wrap_mcp_session`.
- **OpenTelemetry**: `POST /v1/traces` accepts OTLP/HTTP (protobuf or JSON) and maps the OTel GenAI conventions, so OpenLLMetry / OpenInference / any OTel app works without our SDK.
- **MCP**: `wrapMcpClient()` (TS) and `wrap_mcp_session()` (Python) record each MCP tool call as a tool span.
- **Alerts**: error rate, cost, p95, volume and eval score drop → Slack or any webhook, with cooldown and "resolved" messages.
- **Pricing table** for current Claude models; unknown models get no cost instead of a guess.

## Quickstart (about 5 minutes)

Needs Node 22+, pnpm 10 and Docker.

```bash
pnpm install
cp .env.example .env         # first time only; never commit .env
pnpm run bootstrap           # Postgres :5433 + Redis :6380, migrations, seed
pnpm dev                     # ingest :4000, worker, dashboard http://localhost:3000
```

1. Open http://localhost:3000 and create an account. The first account on a fresh install takes over the seeded `Dev` org.
2. Go to **Settings**, create an API key and copy it (it is shown once).
3. Put it in `.env` as `AGENTSCOPE_API_KEY=...`.
4. In a second terminal run `pnpm example`. It runs a traced support agent (a scripted mock of Claude unless `ANTHROPIC_API_KEY` is set).
5. Open **Traces**. Click the red trace, then the failing step, to see the error, input and output.

Check the services with `curl localhost:4000/health`. Note: `pnpm setup` is a pnpm builtin; always use `pnpm run bootstrap`.

## SDK in 15 lines

The SDK is a workspace package (`"@agentscope/sdk": "workspace:*"`); it is not published to npm yet.

```ts
import { AgentScope, redactKeys, wrapAnthropic } from "@agentscope/sdk";
import Anthropic from "@anthropic-ai/sdk";

// Reads AGENTSCOPE_API_KEY and AGENTSCOPE_ENDPOINT (default http://localhost:4000).
const scope = new AgentScope({ redact: redactKeys(), sampleRate: 1 });
const claude = wrapAnthropic(new Anthropic(), scope); // each messages.create → an "llm" span

const answer = await scope.trace(
  "support-agent",
  { input: { question }, userId: "u_42" },
  async () => {
    const order = await scope.span("lookup_order", { type: "tool", input: { id } }, () =>
      lookupOrder(id),
    );
    const res = await claude.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      messages,
    });
    return res.content; // becomes the trace output
  },
);

await scope.flush(); // in serverless code, before returning
```

Full reference: [docs/guide/sdk.md](docs/guide/sdk.md).

## Repo layout

| Path                     | What it is                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `apps/web`               | Next.js 16 dashboard (Better Auth login, traces, trace viewer, settings, `⌘K` palette) |
| `apps/ingest`            | Hono ingest API: `POST /v1/ingest`, `GET /health`                                      |
| `apps/worker`            | BullMQ consumer: micro-batches ingest jobs and writes spans via `SpanStore`            |
| `packages/schema`        | Zod schemas and types for span events and the ingest batch (shared by everything)      |
| `packages/db`            | Drizzle schema + migrations, `SpanStore` / `PostgresSpanStore`, API keys, workspaces   |
| `packages/pricing`       | Model price table and cost calculation                                                 |
| `packages/sdk-ts`        | `@agentscope/sdk`, the TypeScript SDK                                                  |
| `packages/queue`         | BullMQ queue name, job type and connection helpers shared by ingest and worker         |
| `examples/support-agent` | A Claude support agent with three tools, instrumented with the SDK                     |
| `e2e`                    | Playwright tests for the critical dashboard flows                                      |
| `bench`                  | Ingest load test (autocannon)                                                          |

## Commands

| Command                                   | Does                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm run bootstrap`                      | infra up + migrate + seed (first run or after a reset)                         |
| `pnpm infra:up` / `infra:down`            | start / stop Postgres (:5433) and Redis (:6380); data persists                 |
| `pnpm infra:reset`                        | wipe local data and restart containers (then `pnpm run bootstrap`)             |
| `pnpm infra:logs`                         | follow container logs                                                          |
| `pnpm dev`                                | run every app in watch mode (ingest, worker, dashboard)                        |
| `pnpm example`                            | run the traced example agent                                                   |
| `pnpm example:shop`                       | the Trailhead Gear demo app on :3200 (Claude + OpenAI, see examples/gear-shop) |
| `pnpm db:generate` / `db:migrate`         | create a migration after editing `packages/db/src/schema.ts` / apply it        |
| `pnpm db:seed`                            | create the `Dev` org and `default` project                                     |
| `pnpm db:studio`                          | browse the database in Drizzle Studio                                          |
| `pnpm db:create-key [projectSlug] [name]` | create an ingest API key from the terminal (printed once)                      |
| `pnpm check`                              | lint + typecheck + unit tests (needs infra up)                                 |
| `pnpm lint` / `typecheck` / `test`        | the three parts of `check` on their own                                        |
| `pnpm format`                             | auto-fix formatting and import order (Biome)                                   |
| `pnpm e2e`                                | Playwright browser tests (starts `pnpm dev` if it isn't running)               |
| `pnpm bench:ingest`                       | ingest load test against a running `pnpm dev`                                  |
| `pnpm build`                              | production build of all packages                                               |

## Documentation

- [Quickstart](docs/guide/quickstart.md): first trace in 5 minutes (also served at `/docs` by the dashboard)
- [Tutorial](docs/guide/tutorial.md): 15 minutes, no API key: trace an agent, find a quiet failure, build a test set, gate a bad prompt in CI
- [Architecture](docs/guide/architecture.md): data flow, why each piece exists, performance budgets
- [SDK reference](docs/guide/sdk.md) · [Python SDK](sdk-python/README.md)
- [Evals](docs/guide/evals.md) · [CLI & CI](docs/guide/ci.md) · [Deploy](docs/guide/deploy.md)
- [Ingest API](docs/guide/ingest-api.md)
- [Dashboard](docs/guide/dashboard.md): pages and keyboard shortcuts
- [Testing](docs/guide/testing.md): unit tests, browser tests, load test
- [Local setup and troubleshooting](docs/SETUP.md)
- [Product and technical plan](docs/PLAN.md)
- [Roadmap](ROADMAP.md) and daily logs in [docs/log/](docs/log/)
