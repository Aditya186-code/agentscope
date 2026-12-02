# AgentScope — Product & Technical Plan

> Working name. "Sentry for AI agents": trace every agent run, see why it failed, turn failures into regression tests, and catch regressions in CI.

## 1. Problem & positioning

Teams shipping agents (tool loops, MCP, RAG) can't answer basic questions:

- _Why did this run fail / loop / cost $4?_
- _Did my prompt change make things better or worse?_
- _Which tool is slow or erroring?_

Existing tools (LangSmith, Langfuse, Braintrust, Helicone) exist — so we win on a **sharp workflow**, not on breadth:

1. **Trace → Test in one click.** Any production failure becomes a dataset item.
2. **Replay from step N.** Re-run an agent trace from any step with a changed prompt/model, using _recorded_ tool outputs as mocks. Diff the two runs side by side.
3. **Evals in CI.** `agentscope eval` + GitHub Action fails PRs that regress scores, cost, or latency.
4. **OpenTelemetry-native.** Accept OTLP with GenAI semantic conventions so any framework works without our SDK.

### Non-goals (for the first 8 weeks)

- Prompt management/playground product, fine-tuning, gateway/proxy, on-prem enterprise features, billing.

## 2. Architecture

```
 user's app ──(SDK / OTLP)──▶  apps/ingest (Hono)  ──▶  Redis queue  ──▶  apps/worker
                                    │ auth by API key                    │ normalize, cost calc,
                                    ▼                                    │ write spans, alerts,
                               fast 202 Accepted                         ▼ run LLM judges
                                                                 ClickHouse (spans/traces)
 apps/web (Next.js) ◀───── reads ────────────────────────────────  Postgres (orgs, projects,
   dashboard, trace viewer, datasets, experiments                  keys, datasets, experiments)
 packages/cli ── runs user's agent over a dataset locally, uploads results as an experiment
```

**Why the split:** ingestion must be fast and never block the user's app; heavy work (cost calc, judges, alerts) is async. Metadata is relational (Postgres); spans are high-volume, append-only, analytical (ClickHouse). Weeks 1–2 store spans in Postgres behind a `SpanStore` interface; week 3 swaps in ClickHouse.

### Stack

| Concern                   | Choice                                           | Why                             |
| ------------------------- | ------------------------------------------------ | ------------------------------- |
| Monorepo                  | pnpm workspaces + Turborepo                      | one repo for SDK, API, web, CLI |
| Web                       | Next.js (App Router) + Tailwind + shadcn/ui      | fast UI building                |
| Ingest API                | Hono on Node                                     | tiny, fast, typed               |
| Validation / shared types | Zod in `packages/schema`                         | one schema for SDK, API, worker |
| Metadata DB               | Postgres + Drizzle ORM                           | typed migrations                |
| Span store                | ClickHouse (from week 3)                         | cheap analytics at volume       |
| Queue                     | Redis + BullMQ                                   | simple, reliable                |
| Auth                      | Better Auth (GitHub OAuth + email)               | self-hosted, simple             |
| LLM (judges, replay)      | Claude API (user-provided keys stored encrypted) |                                 |
| Local infra               | docker-compose (postgres, redis, clickhouse)     |                                 |
| Tests                     | Vitest, Playwright for critical UI flows         |                                 |

### Repo layout

```
apps/
  web/        Next.js dashboard
  ingest/     Hono ingestion API (/v1/ingest, /v1/otlp)
  worker/     BullMQ consumers
packages/
  schema/     Zod schemas + TS types (Trace, Span, events)
  db/         Drizzle schema + migrations + SpanStore interface/impls
  sdk-ts/     @agentscope/sdk
  cli/        agentscope CLI (eval runner)
  pricing/    model price table + cost calculation
sdk-python/   (week 7)
docker-compose.yml
```

## 3. Data model

**Postgres (metadata)**

- `organizations`, `users`, `memberships`
- `projects` (org_id, name, slug)
- `api_keys` (project_id, prefix, hash, last_used_at) — store only hash; show key once
- `provider_keys` (project_id, provider, encrypted_key) — for replay/judges
- `datasets` (project_id, name), `dataset_items` (dataset_id, input jsonb, expected jsonb, source_trace_id, source_span_id)
- `scorers` (project_id, type: exact|contains|regex|json_schema|llm_judge, config jsonb)
- `experiments` (project_id, dataset_id, name, git_sha, branch, created_by, summary jsonb)
- `experiment_results` (experiment_id, item_id, trace_id, output, scores jsonb, cost, latency_ms)
- `alert_rules` (project_id, metric, threshold, window, channel)

**Span store (ClickHouse)** — one wide `spans` table; a trace = all spans with the same `trace_id`.

```
span_id, trace_id, parent_span_id, project_id,
type        -- 'agent' | 'llm' | 'tool' | 'retrieval' | 'custom'
name, status ('ok'|'error'), error_message,
start_time, end_time, duration_ms,
input, output                -- JSON strings (truncated over a size limit; full payload in object storage later)
model, provider, prompt_tokens, completion_tokens, cache_read_tokens, cache_write_tokens, cost_usd,
session_id, user_id, tags Array(String), attributes Map(String,String),
environment, release
```
Plus a materialized `traces` view: root span info, total cost/tokens, span count, error flag.

## 4. Ingestion contract

`POST /v1/ingest` with `Authorization: Bearer as_live_...`

```json
{ "batch": [
  { "type": "span-start", "span": { "id": "...", "traceId": "...", "parentId": null, "name": "agent", "type": "agent", "startTime": "...", "input": {...} } },
  { "type": "span-end",   "span": { "id": "...", "endTime": "...", "output": {...}, "status": "ok", "usage": {...}, "model": "..." } }
]}
```

- Idempotent by `span.id` (SDK retries are safe).
- Returns `202` immediately after validation + enqueue.
- Limits: batch ≤ 500 events, payload ≤ 5 MB, field truncation at 256 KB.
- `POST /v1/otlp/v1/traces` (week 7): map OTel GenAI semconv attributes → our span model.

## 5. SDK design (TypeScript)

```ts
import { AgentScope, wrapAnthropic } from "@agentscope/sdk";
const as = new AgentScope({ apiKey: process.env.AGENTSCOPE_API_KEY });
const claude = wrapAnthropic(new Anthropic());          // auto-creates 'llm' spans

await as.trace("support-agent", { userId, sessionId, input }, async (t) => {
  const plan = await claude.messages.create({...});     // child span, tokens + cost captured
  const docs = await t.span("search_docs", { type: "tool" }, () => search(q));
  return answer;                                        // becomes trace output
});
```

- Context propagation via `AsyncLocalStorage` (no manual parent passing).
- Background batching: flush every 1s or 100 events; `await as.flush()` for serverless.
- Never throw into user code; drop + warn on failure. Sampling option.
- Wrappers: Anthropic, OpenAI, MCP client tool calls (week 7), fetch-based generic.

## 6. Replay design (the hard, differentiating part)

An agent run = sequence of LLM calls interleaved with tool calls. To replay from step N:

1. Take recorded LLM request params for span N (messages, system, tools, model).
2. Let the user edit prompt/system/model in the UI.
3. Re-run that LLM call server-side with the project's provider key.
4. If the new response calls a tool **with the same name + args** as recorded → return the recorded tool output (mock). If different → stop and mark "diverged" (we can't run their tools), showing the diff up to divergence.
5. Show both runs side by side: step diffs, tokens, cost, final output.

v2 (post-week 8): "live replay" via a user-hosted tool endpoint so divergent branches can actually execute.

## 7. Evals design

The agent code lives in the user's environment, so **experiments run client-side**:

```bash
npx agentscope eval run --dataset refund-cases --entry ./evals/agent.eval.ts
```

- `agent.eval.ts` exports `async (input) => output`; CLI runs each dataset item (with concurrency), traces each run, applies scorers, uploads an experiment.
- Scorers: exact, contains, regex, JSON schema, numeric threshold, LLM-as-judge (rubric + 1–5 score + reasoning, using Claude).
- Compare view: experiment A vs B, per-item score deltas, regressions highlighted.
- CI: `agentscope eval run --baseline main --fail-on "score<-0.05,cost>+20%"` and a GitHub Action that posts a summary comment on the PR.

## 8. Success criteria at end of week 8

- I instrument one real agent of my own and use the dashboard daily.
- Ingest sustains 1k spans/sec on a laptop without dropping data.
- Trace → dataset item → experiment → CI failure works end to end.
- Public deploy + docs + 2-minute demo video; 5 external people tried it.

## 9. Risks

| Risk                           | Mitigation                                                  |
| ------------------------------ | ----------------------------------------------------------- |
| Scope creep (it's a big space) | Non-goals list above; one feature per week                  |
| ClickHouse learning curve      | `SpanStore` interface; Postgres works until week 3          |
| Replay correctness             | Strict "diverged" stop; no pretending we can run user tools |
| Large payloads                 | Truncate + size limits from day 1; object storage later     |
| Secrets in traces              | Redaction hook in SDK (`mask: (span) => span`) from week 2  |

## 10. Speed & UI principles (apply from day 1)

Speed is the product. Every feature ships within these budgets; if it can't, cut scope rather than the budget.

### Performance budgets

| Area                      | Budget                                                                |
| ------------------------- | --------------------------------------------------------------------- |
| SDK overhead in user code | < 0.1 ms per span, zero network on the hot path (background batching) |
| Ingest `POST /v1/ingest`  | p99 < 20 ms (validate → enqueue → 202), 1k+ spans/sec on a laptop     |
| Dashboard pages (server)  | < 200 ms to first byte on 1M spans                                    |
| Trace viewer              | opens a 10k-span trace in < 300 ms, scrolls at 60 fps                 |
| Initial JS per page       | < 150 KB gzipped                                                      |
| Any user action           | visible response < 100 ms (optimistic UI)                             |

### How we hit them

- **Read path:** Server Components fetch data; client JS only for interactive parts. Pagination by cursor, never `OFFSET`. Every list query has an index (Postgres) or matching `ORDER BY` key (ClickHouse).
- **Big lists/trees:** virtualized (TanStack Virtual). Span payloads load lazily when a span is selected, not with the trace.
- **Charts:** uPlot (tiny, fast), not heavy chart libraries.
- **No heavy deps:** check bundle size before adding a library (`pnpm why`, bundle analyzer). Prefer platform APIs.
- **Writes:** batch inserts; the worker writes in chunks, never row by row.
- **Measure, don't guess:** `autocannon` for ingest, Lighthouse/bundle analyzer for web, `EXPLAIN` for every new query. Benchmarks live in `bench/` and run before each week's demo.

### UI principles

- **Dense, calm, fast** — like Linear/Raycast: small type, tight spacing, neutral palette, one accent color, dark + light themes.
- **Keyboard-first:** `⌘K` command palette, `j/k` to move through traces/spans, `/` to search, `Esc` to close panels.
- **One screen to debug:** trace list → split view (span tree left, waterfall + inspector right). No page reloads, URL reflects state (shareable links).
- **Every number is clickable** to the filtered view behind it.
- **Empty states teach:** show the exact snippet with the user's real API key.
- Components: shadcn/ui + Tailwind, Geist font, lucide icons. No custom design system until needed.

### Don't overthink

- Decisions in this plan are final for the 8 weeks unless a benchmark proves them wrong.
- Build the simplest thing that meets the budget; refactor when a test or benchmark asks for it, not before.
