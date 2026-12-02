# docs/PLAN.md digest (read the full plan only for §6 replay / §7 evals detail)

**Pitch:** "Sentry for AI agents". Win on a sharp workflow, not breadth: (1) trace → dataset item in one click, (2) replay from step N with recorded tool outputs as mocks + side-by-side diff, (3) evals in CI that fail regressing PRs, (4) OTLP-native (OTel GenAI semconv).
**Non-goals (8 weeks):** prompt playground, fine-tuning, gateway/proxy, on-prem enterprise, billing.

## Architecture (§2)

SDK/OTLP → `apps/ingest` (Hono, API-key auth, fast 202) → Redis/BullMQ → `apps/worker` (normalize, cost, write spans, later alerts + LLM judges) → ClickHouse spans; Postgres for metadata. `apps/web` reads both. `packages/cli` (week 6) runs the user's agent over a dataset locally and uploads an experiment. `sdk-python/` in week 7.

## Planned data model (§3) — not built yet

`datasets`, `dataset_items` (input, expected, source_trace_id/span_id), `scorers` (exact|contains|regex|json_schema|llm_judge, config), `experiments` (dataset, git_sha, branch, summary), `experiment_results` (item, trace, output, scores, cost, latency_ms), `alert_rules` (metric, threshold, window, channel).

## Ingest contract (§4)

`POST /v1/ingest`, `Bearer as_live_…`, `{batch:[span-start|span-end]}`; idempotent by span id; batch ≤ 500, body ≤ 5 MB, fields truncated at 256 KB. Week 7: `POST /v1/otlp/v1/traces`.

## Replay (§6)

Take recorded LLM params at step N → user edits prompt/system/model → re-run server-side with project's provider key → tool call with same name + args returns recorded output; otherwise stop as "diverged" → side-by-side diff (steps, tokens, cost, output). Live replay via user-hosted tool endpoint is post-week-8.

## Evals (§7)

Experiments run client-side: `npx agentscope eval run --dataset X --entry ./evals/agent.eval.ts` (exports `async (input) => output`), concurrency, scorers (exact, contains, regex, JSON schema, numeric threshold, LLM judge rubric 1–5 + reasoning). Compare A vs B per item. CI: `--baseline main --fail-on "score<-0.05,cost>+20%"` + GitHub Action PR comment.

## Weeks (ROADMAP.md is the source of truth for status)

1 SDK → ingest → Postgres ✓ · 2 dashboard, auth, filters, ⌘K, e2e ✓ · 3 BullMQ + ClickHouse + overview + benches ✓ · **4 replay & diff (current)** · 5 datasets, scorers, experiments, compare · 6 CLI + `--fail-on` + GitHub Action · 7 OTLP, Python SDK, MCP instrumentation, Slack alerts · 8 deploy, docs site, onboarding, demo/launch. Later: live replay, sessions view, roles/billing/Helm, online evals.

## End of week 8 success (§8)

Author uses it daily on a real agent; 1k spans/s on a laptop without loss; trace → dataset → experiment → CI failure end to end; public deploy + docs + 2-min demo; 5 external users.

## Budgets (§10) — cut scope, not budget

| Area                     | Budget                                       |
| ------------------------ | -------------------------------------------- |
| SDK overhead             | < 0.1 ms/span, zero network on hot path      |
| Ingest `POST /v1/ingest` | p99 < 20 ms, ≥ 1k spans/s laptop             |
| Dashboard server         | < 200 ms TTFB on 1M spans                    |
| Trace viewer             | 10k-span trace opens < 300 ms, 60 fps scroll |
| Initial JS               | < 150 KB gz per page                         |
| Any user action          | visible response < 100 ms (optimistic UI)    |

**How:** Server Components fetch, client JS only for interactive bits; cursor pagination, never OFFSET; every list query has an index / matching CH ORDER BY; virtualize big lists (TanStack Virtual); span payloads load lazily; batch writes; check bundle size before adding deps; measure (`bench/`, EXPLAIN, bundle analyzer) before each demo.
**UI:** dense, calm, fast (Linear/Raycast); one accent, dark + light; keyboard-first (`⌘K`, `j/k`, `/`, `Esc`); one screen to debug, URL reflects state; every number clickable to its filtered view; empty states show the real snippet with the user's key; Geist, lucide.
**Don't overthink:** plan decisions are final unless a benchmark proves them wrong; simplest thing that meets the budget.

## Where the code already diverges from PLAN (intentional)

Charts: dependency-free `TimeChart`, not uPlot. Auth: email/password (+ optional GitHub), Better Auth browser client replaced by `lib/auth-client.ts`. Spans: Postgres store kept alongside ClickHouse (`createSpanStore`). No shadcn/ui or lucide dependency in `apps/web` so far.
