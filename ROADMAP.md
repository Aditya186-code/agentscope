# AgentScope Roadmap

Each week ends with a **demo** — something I can show working. Tick boxes as I go; update "Current focus" at the start of each session.

**Current focus:** next-features done (components, Claude Code team view, fix loop); gateway next (`docs/design/gateway.md`) (`docs/design/next-features.md`). Done before: UI redesign (`docs/design/redesign.md`), phases 1 (foundation), 1b (Production/Evals switch) 2 (Home + charts), 3 (Trace page) and 4 (Traces list: query bar, saved views, failed-step count) 5 (Issues + Sessions) and 6 (Experiments auto-baseline + verdict, Review fix, Datasets/Prompts/Replays headers) and 7 (Settings tabs < 150 KB, mobile pass, audit) done. Redesign complete. Before that: research-backed features (`docs/research/post-week-8-roadmap.md`). Day logs: `docs/log/`

---

## Week 1 — Foundations: SDK → API → DB

- [x] Monorepo: pnpm + Turborepo, TS config, Biome (lint+format), Vitest
- [x] docker-compose: Postgres, Redis (ClickHouse added week 3)
- [x] `packages/schema`: Zod schemas for span events + ingest batch
- [x] `packages/db`: Drizzle schema (orgs, projects, api_keys, spans-in-postgres), `SpanStore` interface
- [x] `apps/ingest`: `POST /v1/ingest` with API-key auth, validation, idempotent insert
- [x] `packages/sdk-ts`: `trace()`, `span()`, AsyncLocalStorage context, batching + flush
- [x] `wrapAnthropic()` capturing model, tokens, latency
- [x] `packages/pricing`: price table + cost calc
- [x] `examples/support-agent`: small real Claude tool-using agent instrumented with the SDK
- **Demo:** run the example agent → rows appear in Postgres with correct tree + cost

## Week 2 — Dashboard & trace viewer

- [x] Next.js app, Better Auth (email + password), org/project created on sign-up
- [x] GitHub sign-in (code ready; turns on when `GITHUB_CLIENT_ID`/`SECRET` are set, see SETUP.md)
- [x] API key create/revoke page, project switcher, create project
- [x] Traces list: time, name, status, duration, cost, tokens; pagination (pulled into week 1)
- [x] Trace detail: span tree (collapsible), waterfall timeline, span inspector (input/output JSON, pretty messages view for LLM spans) (pulled into week 1)
- [x] Trace search + filters (status, agent, model, tag, user, time range, min cost, min duration), state in the URL
- [x] `⌘K` command palette (go to, filter presets, trace search, switch project, sign out), lazy-loaded
- [x] First-load JS under 150 KB gz on every page (133–141 KB)
- [x] SDK: redaction hook (`redactKeys()`), per-trace sampling, error type + stack frames
- [x] Playwright suite for the critical flows (`pnpm e2e`); revoked keys stop working instantly
- **Demo:** sign in, create key, run agent, click into a trace and understand exactly what happened

## Week 3 — Scale: queue + ClickHouse

- [x] Ingest → BullMQ → worker; ingest returns 202 instantly (worker micro-batches writes)
- [x] ClickHouse `spans` table + `traces` materialized view; `ClickHouseSpanStore` (same test suite as Postgres)
- [x] Filters & search: status, model, tag, cost/latency range, full-text on name (both stores)
- [x] Load test script (`pnpm bench:ingest`): p99 7–11 ms at 2k spans/s; 55k spans/s accepted; 24k spans/s stored
- [x] Project overview page: volume, error rate, p50/p95 latency, cost over time (every number links to its traces)
- [x] Read benchmark (`pnpm bench:read`): every dashboard query < 70 ms on 1M spans
- **Demo:** load test runs while dashboard stays fast; charts update

## Week 4 — Replay & diff

- [x] Store full LLM request params on llm spans (`wrapAnthropic` already records the whole request)
- [x] Encrypted provider keys per project (AES-256-GCM, Settings → Model provider)
- [x] "Replay from this step": edit system/prompt/model → re-run with recorded tool mocks, divergence detection
- [x] Side-by-side run diff (steps, outputs, tokens, cost) at `/compare`
- **Demo:** take a bad trace, fix the prompt in the UI, replay, see the improved diff

## Week 5 — Datasets, scorers, experiments

- [x] "Add to dataset" from any trace/span (input + expected output editable)
- [x] Datasets UI (CRUD, import/export JSONL)
- [x] Scorers: exact, contains, regex, JSON schema, numeric, LLM-judge (rubric) in `packages/evals`
- [x] Experiments + compare view (A vs B, per-item deltas); upload via `POST /v1/experiments`
- **Demo:** 10 failed traces → dataset → two experiments → see which prompt wins

## Week 6 — CLI & CI

- [x] `packages/cli`: `agentscope eval run` with concurrency, scorers, upload
- [x] Baseline comparison + `--fail-on` thresholds
- [x] GitHub Action posting PR summary comment (`.github/actions/eval`; CI workflow for the repo too)
- **Demo:** open a PR that makes the agent worse → CI fails with a clear comment

## Week 7 — Breadth

- [x] OTLP endpoint mapping OTel GenAI semantic conventions
- [x] Python SDK (decorator `@trace`, Anthropic wrapper)
- [x] MCP tool call instrumentation
- [x] Alerts: error rate / cost / score drop → Slack webhook
- **Demo:** a Python agent and an OTel-instrumented app both show up; Slack alert fires

## Week 8 — Launch

- [x] Deploy-ready: Dockerfile (ingest/worker/web/migrate), `docker-compose.prod.yml`, Fly configs, worker health, sign-up switch, [deploy guide](docs/guide/deploy.md). **Going live needs your accounts:** run the guide's steps.
- [x] Docs site (`/docs`, static from `docs/guide`), quickstart, landing page at `/`
- [x] Onboarding: empty project → create key in place → TS/Python/OTel snippet with the real key → waits for the first trace
- [x] Demo video script + HN / X / Reddit drafts in `docs/launch/` (not posted; record + post yourself)
- **Demo:** a stranger gets a trace in under 5 minutes

## After week 8 (research-backed, `docs/research/post-week-8-roadmap.md`)

- [x] Agent Issues: loop / swallowed tool error / runaway / truncated / unknown tool / stuck / expensive / error detectors, grouped like Sentry issues; resolve → regressed; new-issue alerts
- [x] "Why did this fail?": Claude (project key) names the culprit step + fix; "Replay with this fix" opens the replay pre-filled
- [x] Multi-provider: `wrapOpenAI` / `wrap_openai`, OpenAI prices, per-project custom model prices (Settings) with "unpriced models" hint
- [x] Sessions: runs sharing a session id as one conversation; pushback / asked-again turns flagged
- [x] Online scoring: sampled rubric judges on production runs, cheap-first cascade (rules → Haiku → Opus if unsure), monthly budget cap
- [x] Read API (`/api/v1/*`) + `agentscope mcp` server for Claude Code / Cursor; read-only vs ingest key scopes
- [x] Prompt version tracking: auto hash of system prompt + tools on every LLM span; Prompts page compares error rate, latency, cost, score, issue rate per version
- [x] Cost advice ("Spend less" on Overview): cache hit rate + $ saved per model, tips with monthly $ (cache the prefix, stabilize prefix, unused cache writes, smaller model)
- [x] Batch replay: edit a prompt version's (or an issue's) system prompt, replay up to 50 runs, fixed / broke / changed / same per run
- [x] Big traces: virtualized span tree (10k spans: open 8.2 s → 2.1 s, j/k 1.2 s → ~45 ms per key, 44 DOM rows instead of 10,001)
- [x] Light/dark/system theme; faster navigation (streamed badge, skeletons, router cache, batched span loads)
- [x] Claude Code / Agent SDK / Claude Platform OTel traces (`claude_code.*`, `anthropic.*`), tokens counted once; docs page
- [x] End-user feedback: public feedback keys, `POST /v1/feedback` (CORS), `sendFeedback` browser helper, thumbs on the trace page, "thumbs down" review source
- [x] Demo app `examples/gear-shop` (Claude + OpenAI, A2A, feedback, eval) with a try-everything checklist
- [x] Agents calling agents: W3C `traceparent` via `inject()` / `trace(..., {parent})` in both SDKs (A2A metadata, HTTP headers)
- [x] Full-text search over every span's input, output and error (`input:` / `output:` prefixes), both stores, < 50 ms on 1M spans
- [x] Tool scorers (`tool_called`, `tool_sequence`, `tool_success`): the eval CLI records each item's tool spans in-process via `SpanOptions.toolCalls`
- [x] Claude Code skill (`agentscope skill install`): teaches Claude Code to debug from issues → trace → span via the MCP server
- [x] Retention (per-project days, hourly sweep) + delete a user's data (GDPR) in Settings → Privacy
- [x] Docs: 15-minute tutorial (`docs/guide/tutorial.md`), checked end to end by `e2e/tests/tutorial.spec.ts`
- [x] Provider-key hardening: ciphertext bound to project (AAD), key ids + rotation (`db:rotate-provider-keys`), "no stored keys" env mode, stricter base-URL checks; Security docs page

## Next: integrations + fix loop (`docs/design/next-features.md`)

- [x] Components: `component` span column (`skill:`/`agent:`/`mcp:`/`tool:`), Tools page, `component:` filter, Home card, failure-rate alert
- [x] Claude Code team view: developer (email) + repo per run, `/claude-code` page (spend, developers, repos, permission waits, components)
- [x] Fix loop: test the suggested fix in one click, Ship panel (regression dataset + fix record), MCP `list_fixes`/`get_fix` + skill applies it in the repo

## Later (month 3+)

- Gateway (optional proxy: change one base URL; budgets, caching, fallback, firewall). Plan: `docs/design/gateway.md`.
- Traces list: sortable columns (cost, duration) with a matching cursor; shared (team) saved views.
- Live replay via user-hosted tool endpoint
- Team roles, usage-based billing, self-host Helm chart
- From `docs/research/post-week-8-roadmap.md` (Dec 2026 competitive research):
  - **Agent Issues**: detectors for loops, stuck agents, swallowed tool errors, step-limit hits, cost spikes; grouped like Sentry issues, linked to replay + datasets
  - **"Why did this fail?"** Claude assistant that points at the failing step and pre-fills a replay fix
  - **Replay v2**: batch replay as an experiment / CI gate
  - Cost + loop alerts (done: cost-per-trace spike vs 7-day normal, daily digest), opt-in SDK budget guard (done: `budget` on traces, `BudgetExceededError`); AgentScope MCP server + public API (done)
  - Harden provider-key storage before launch (a competitor's 2026 breach forced key rotation): KMS/envelope keys, key-use audit log
  - PII masking on ingest (done: Settings → Privacy, worker-side, fails closed)
  - Multi-agent graph (done: trace page `g`, agents grouped by name, handoff counts, per-agent LLM/tools/cost/errors)
  - Review queues (done: `/review`, keyboard verdicts, verdict → dataset item, judge-vs-human agreement)
  - OTel GenAI attribute mapping on ingest; pricing for non-Claude models (done: OpenInference, Vercel AI SDK, OpenLLMetry dialects; Gemini 2.5 Pro/Flash prices)
