# Code map (read this before opening source)

Packages export TS source (`"exports": "./src/index.ts"`, no build step). Import as `@agentscope/<pkg>`.

## packages/

- `schema/src/span.ts` — Zod ingest contract: `SpanStart`, `SpanEnd`, `IngestEvent` (discriminated on `type`), `IngestBatch` (≤ `MAX_BATCH_SIZE`=500), `Usage`, `SPAN_TYPES`. Only place span types are defined.
- `db/src/schema.ts` — Drizzle tables: organizations, projects, api_keys, provider_keys, spans (PG span store), users/sessions/accounts/verifications (Better Auth), memberships. Migrations in `db/drizzle/NNNN_*.sql`.
- `db/src/span-store.ts` — `SpanStore` interface (writeEvents, getTrace, listTraces, getTraceFacets, getTraceSpans, getSpan, getOverview) + `PostgresSpanStore`, `fillBuckets`, `decodeCursor`, types `TraceSummary/TraceFilters/Overview…`.
- `db/src/clickhouse/schema.ts` — `CLICKHOUSE_MIGRATIONS` DDL list (`spans`, `traces`, `traces_mv`), run in order every `db:migrate`; `clickhouse/client.ts` — `createClickHouse`, `migrateClickHouse`; `clickhouse/store.ts` — `ClickHouseSpanStore`, `previewText`, `purgeDeletedProjects`.
- `db/src/store-factory.ts` — `createSpanStore(db)` / `spanStoreKind()`: CH if `CLICKHOUSE_URL`, else PG.
- `schema/src/eval.ts` — `ScorerConfig`, `Score`, `ExperimentResult`, `ExperimentUpload`, `DatasetItemInput`.
- `evals/src/` — pure: `scorers.ts` (`runScorer`, `scorerName`, judge prompt/parse, tool_* scorers + `isSubset`), `json-schema.ts` (`validateJsonSchema`), `experiment.ts` (`runExperiment`, `summarize`, `compareExperiments`, `resultKey`).
- `db/src/evals.ts` — datasets/items/experiments CRUD (`createDataset`, `listDatasets`, `addDatasetItems`, `getDatasetItem`, `toJsonl`, `saveExperiment`, `getExperiment`, `listExperiments`…), all take `projectId`.
- `evals/src/ci.ts` — `parseFailOn`, `checkFailOn`, `markdownSummary`, `COMMENT_MARKER`.
- `evals/src/explain.ts` — "why did this fail": `traceTranscript`, `explainRequest` (forced `report_cause` tool), `parseExplanation` (drops made-up span ids). DB: `db/src/explanations.ts` (`requestExplanation`/`saveExplanation`/`getExplanation`, latest request wins). Worker: `worker/src/explain.ts` `runExplainJob` on queue `explain`. UI: `traces/[traceId]/why-panel.tsx` (lazy).
- `cli/` — `agentscope` bin (`bin/agentscope.mjs` → tsx → `src/main.ts`); logic in `src/run.ts` `runEval(opts, deps)` (injected fetch/import/fs, tested), `src/api.ts` ingest client, `src/mcp.ts` MCP server (`agentscope mcp`), `src/skill.ts` + `skill/SKILL.md` (`agentscope skill install`, Claude Code skill). Action: `.github/actions/eval`; CI: `.github/workflows/ci.yml`.
- `db/src/reviews.ts` — review queue (`enqueueReviews`, `nextReview`, `submitReview`, `skipReview`, `lowScoreTraceIds`, `judgeAgreement`); web `app/(app)/review/` + `lib/reviews.ts` (`pickForReview`, `rootRun`).
- `db/src/pii.ts` — `redactPii` / `redactEvents` (Settings → Privacy masking, applied in the worker), `projectRedactsPii`.
- `db/src/alerts.ts` — alert rules/events CRUD, pure `alertMetricValue`, `decideAlert`, `alertMessage`, `digestDue`/`digestMessage` (daily digest), `deliverAlert` (Slack/webhook, never throws), `ALERT_METRICS` (incl. `cost_spike`).
- `sdk-ts/src/mcp.ts` — `wrapMcpClient` (callTool → tool span). Python SDK: `sdk-python/` (stdlib only; `python3 -m unittest discover -s tests`).
- `db/src/issue-detect.ts` — pure detectors `detectIssues(spans)` → `Detection` (kind, fingerprint, culprit span), `ISSUE_KINDS`, `normalizeMessage`, `rootOf`. `db/src/issues.ts` — `recordDetection` (idempotent per trace; new/regressed), `listIssues`, `getIssue`, `setIssueStatus`, `issuesForTrace`, `issueDailyCounts`.
- `db/src/merge.ts` — `mergeEvents` (start+end → one row, cost via pricing), `truncatePayload` (256 KB → preview + `_truncated`).
- `db/src/api-keys.ts` — `generateApiKey`, `hashApiKey`, `createApiKey`, `ApiKeyResolver`/`createDbApiKeyResolver` (cached), `KEY_REVOKED_CHANNEL`, `listApiKeys`, `revokeApiKey`, `findProjectBySlug`.
- `db/src/provider-keys.ts` — `encryptSecret`/`decryptSecret` (AES-256-GCM), `encryptionKey`, `validateBaseUrl`, `set/get/list/deleteProviderKey`.
- `db/src/workspaces.ts` — `provisionWorkspace` (on sign-up), `listUserProjects`, `createProject`.
- `db/src/migrate.ts` — `migrateDb`; `db/src/scripts/` — migrate, seed, create-key, backfill-clickhouse.
- `db/test/` — `global-setup.ts` (creates `agentscope_test` in PG + CH), `stores.ts` `makeStores()` (runs a test against both stores), `env.ts`.
- `queue/src/index.ts` — BullMQ: `createIngestQueue`, `IngestJob`, `ingestJobOptions`, `workerConnection`; `createReplayQueue`, `ReplayJob`, `REPLAY_QUEUE`.
- `replay/src/index.ts` — pure replay engine: `runReplay`, `recordedToolResults`, `toolKey`, `stableStringify`, `applyEdits`, `cannotReplay`. Model call injected.
- `pricing/src/` — `prices.ts` (`PRICES` Claude, `OPENAI_PRICES`), `cost.ts` `calculateCost(model, usage, custom?)` + `normalizeModel`; unknown model → null. Per-project prices: `db/src/model-prices.ts` (`model_prices` table, `customPrices`, `unpricedModels`); worker passes them to `store.writeEvents(p, ev, { prices })` (60 s cache).
- `sdk-ts/src/` — `client.ts` `AgentScope` (trace/span/startSpan/flush/shutdown, batching, sampling, redact, `inject`/`traceparent`/`parseTraceparent` W3C context, `toolCalls`), `anthropic.ts` `wrapAnthropic`, `openai.ts` `wrapOpenAI`/`openaiUsage`, `redact.ts` `redactKeys`, `json.ts` JSON-safe snapshot.

## apps/

- `ingest/src/app.ts` — `createApp(deps)` Hono factory: `GET /health`, `POST /v1/ingest` (auth → validate → enqueue → 202; 400/401/413/503), `POST /v1/traces` (OTLP: `otlp/protobuf.ts` hand-written decoder, `otlp/map.ts` GenAI semconv + OpenInference / Vercel AI SDK / OpenLLMetry dialects → events), datasets/experiments routes. `server.ts` wires real deps + Redis revocation subscriber.
- `worker/src/process.ts` — `createBatcher` (micro-batching), `createProcessor`. `main.ts` — ingest Worker, replay Worker, experiments Worker (+ `checkScoreDrop`), 60 s alert check (`alerts.ts`, Redis lock), issue scan every 5 s (`issues.ts` `scanDueTraces`; batcher `onWritten` → Redis zset `agentscope:issue-scan`, due 30 s after a trace's last write), hourly CH purge, 10 s stats log. `replay.ts` — `runReplayJob` writes the replay as a new trace.
- `web/lib/` — `server.ts` (`db`, `store`, `redis()`, `replayQueue()`; server-only), `session.ts` (`requireContext`, `getContext`, `PROJECT_COOKIE`), `auth.ts` (Better Auth server), `auth-client.ts` (25-line fetch client; use instead of `better-auth/react`), `filters.ts` (URL ⇄ `TraceFilters`, `tracesHref`), `overview.ts`, `format.ts` (fmtDuration/Cost/Tokens/Ago, previewInput), `read-api.ts` (`readApi()` wrapper for `app/api/v1/*`: read-scoped Bearer key → projectId), `eval-format.ts` (client-safe score formatting, parseLoose), `evals.ts` (server: `parseJsonl`).
- `web/lib/ttl-cache.ts` — `ttlCache` per-process TTL memo (used for `traceFacets` in `lib/server.ts`). `app/(app)/loading.tsx` — nav skeleton.
- `web/components/` — `ui.tsx` server-safe UI kit (Button/ButtonLink/buttonClass, Badge, Count, PageHeader, PageBody, Panel, Stat, EmptyState, Segmented, NONE), `icons.tsx` inline SVG icons. Design brief + phases: `docs/design/redesign.md`.
- `web/app/theme-toggle.tsx` — `ThemeToggle` + `setTheme` (System/Light/Dark; tokens in `globals.css` use `light-dark()`).
- `web/app/(app)/` — authed pages: `layout.tsx` (sidebar shell, palette + shortcuts hosts), `sidebar.tsx` (server-rendered nav; client bits in `sidebar-islands.tsx`, `as_sidebar` cookie), `project-switcher.tsx` (trigger; lazy `project-switcher-menu.tsx`), `shortcuts.tsx` (`?` → lazy `shortcuts-dialog.tsx`), `user-menu.tsx`, `env-switch.tsx` (Production/Evals/All server-action form, `as_env` cookie via `lib/env.ts` `getEnv`/`toStoreEnv`; applied on overview, traces, sessions), `overview/` = Home (window/deltas in `lib/overview.ts`; `time-chart.tsx` chart engine: ghost, band, click → `/traces?from&to`, drag-zoom, table; `spend-less.tsx` cost tips via `store.getLlmUsage` + `pricing/src/advice.ts`), `traces/page.tsx` (list + `filter-bar.tsx` query bar via `lib/query.ts` parse/toQuery, lazy `saved-views.tsx` localStorage views, `list-keys.tsx` j/k), `traces/[traceId]/` (`trace-view.tsx` header/Tree + keys, lazy `inspector.tsx` and `transcript.tsx`, `payload.ts` `usePayload` cache, `shared.ts` colours + `as_trace_view` cookie, `replay-dialog.tsx`, lazy `agent-graph.tsx` via `lib/agent-graph.ts`), `compare/` (replay vs original; logic in `lib/compare.ts`), `datasets/` (list, `[id]` detail + `dataset-tools.tsx`, `item-dialog.tsx`), `issues/` (list, `[id]`, `issue-actions.tsx`), `replays/` (batch replay: `new` form → `startBatchReplayAction`, `[id]` verdicts via `lib/batch-replay.ts`, run picking in `lib/replay-batches.ts`), `prompts/` (versions via `store.listPromptVersions` + `traceQuality`; helpers `lib/prompts.ts`), `sessions/` (list via `store.listSessions`, `[id]` chat view; text + frustration helpers in `lib/sessions.ts`), `experiments/` (list `experiment-table.tsx`, `[id]`, `compare/`, shared `parts.tsx`), `dialog.tsx` (modal shell + button classes), `settings/` (`score-rules-panel.tsx` online scoring, `keys-panel.tsx`, `provider-key-panel.tsx`, `alerts-panel.tsx`), `palette/` (`commands.ts` ranking, lazy `palette.tsx`), `actions.ts` (ALL server actions).
- `web/app/api/` — `auth/[...all]` (Better Auth), `traces/[traceId]/spans/[spanId]` (lazy span payload, `getContext()`→401).
- `web/app/page.tsx` — landing (signed-out; signed-in → /traces). `web/app/docs/` — static docs site; pages + link rewriting in `web/lib/docs.ts` (`DOC_PAGES`: add a guide there).
- `web/app/(app)/snippet.tsx` — shared setup snippet (TS/Python/OTel tabs, `CopyField`); `traces/first-trace.tsx` — empty-project onboarding (lazy).
- `web/app/login/` — sign in / sign up form (`?mode=signup`; hidden when `AGENTSCOPE_DISABLE_SIGNUP=true`). `web/AGENTS.md`: Next 16 differs from training data; read `node_modules/next/dist/docs/` before Next APIs.

## Other

- OTLP Claude dialects (`claude_code.*`, `anthropic.*`) live in `apps/ingest/src/otlp/map.ts`; user docs `docs/guide/claude.md`.
- End-user feedback: `POST /v1/feedback` (ingest, CORS, feedback/ingest keys) → `feedback` queue → worker `saveFeedback` (`packages/db/src/feedback.ts`); trace page `FeedbackChip`; review source `thumbs_down`; SDK `@agentscope/sdk/feedback`.
- Retention / GDPR: `packages/db/src/retention.ts` (`purgeTraces`, `applyRetention`, derived-row cleanup), `SpanStore.deleteTraces` in both stores, worker hourly sweep, Settings → Privacy forms.
- `docs/guide/tutorial.md` ↔ `e2e/tests/tutorial.spec.ts` (same steps; mock agent + `examples/support-agent/evals/refunds.jsonl`; change them together).
- `e2e/tests/*.spec.ts` + `helpers.ts` (`signUp`, `createKey`, `sendTrace`, `waitForTrace`, `row`); `teardown.ts` deletes e2e-* users.
- Deploy: `Dockerfile` (targets ingest/worker/web/migrate), `docker-compose.prod.yml`, `deploy/fly/`. Launch drafts: `docs/launch/`.
- `bench/ingest.ts`, `bench/read.ts` — load/read benchmarks. `examples/support-agent/` — traced Claude agent (mock unless `ANTHROPIC_API_KEY`). `examples/gear-shop/` — real demo app (Claude assistant + OpenAI expert over A2A, feedback, sessions, eval; README = try-everything checklist).
- Docs: `docs/guide/*` (user-facing: architecture, sdk, ingest-api, dashboard, testing), `docs/log/*` (per-week logs), `ROADMAP.md` (tasks), `docs/PLAN.md` (digest: `docs/context/PLAN-summary.md`), gotchas: `docs/context/decisions.md`.

## Where to change things

- **Add a span field:** `schema/src/span.ts` → `db/src/schema.ts` + `pnpm db:generate` → `merge.ts` (`mergeEvents`) → CH: append to `CLICKHOUSE_MIGRATIONS` in `clickhouse/schema.ts` an `ALTER TABLE spans ADD COLUMN IF NOT EXISTS x SimpleAggregateFunction(anyLast, Nullable(T))` (the CREATEs are IF NOT EXISTS, so editing them won't touch existing DBs; `traces`/`traces_mv` too if the list needs it) + `toRow`/`SPAN_COLUMNS` in `clickhouse/store.ts` → SDK (`client.ts`/`anthropic.ts`) → tests in `span.test.ts`, `merge.test.ts`, `span-store.test.ts`.
- **Add a store query:** add method to `SpanStore` in `span-store.ts`, implement in BOTH `PostgresSpanStore` and `ClickHouseSpanStore`, test via `makeStores()` (one test, two stores). Check `pnpm bench:read` (< 200 ms @ 1M spans).
- **Add a dashboard page:** `web/app/(app)/<name>/page.tsx` server component, `const ctx = await requireContext()`, query `store.*(ctx.project.projectId, …)`; add to `sidebar.tsx` GROUPS + `palette/palette.tsx`; build it from `components/ui.tsx`; client parts small, non-first-paint UI via `next/dynamic`. API route: `getContext()` → 401.
- **Add a mutation:** server action in `web/app/(app)/actions.ts` (re-checks session via `context()`, scoped to current project).
- **Add a worker job:** queue name + job type + producer in `packages/queue`, consumer `new Worker(...)` in `worker/src/main.ts`, logic in its own testable file (see `replay.ts`/`process.ts`) with injected deps.
- **Add a Postgres table:** `db/src/schema.ts` → `pnpm db:generate` → `pnpm db:migrate`; db fn in new `db/src/<x>.ts`, export from `db/src/index.ts`.
- **Add an e2e test:** `e2e/tests/<flow>.spec.ts` using `helpers.ts`; only for critical flows; users must be `e2e-*@agentscope.local`.
