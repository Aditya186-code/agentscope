# Decisions & gotchas (check here before re-deriving design)

Verified against code as of Week 4. One bullet per decision; add new ones at the end of their section.

## Ingest / SDK

- SDK generates span ids → ingest is idempotent on retries. start + end events merge into one row (`mergeEvents`); an end arriving before its start still works.
- SDK: batches every 1 s or 100 events, timer `unref`'d; failed send retried once then dropped (`scope.dropped`); queue capped at 10k; one warning per problem type. User errors recorded then rethrown unchanged. No API key → SDK disabled.
- Sampling decided once per trace (trace is complete or absent). Redactor that throws → value becomes `"[redaction failed]"`.
- `wrapAnthropic` records the full request params (replay needs them); streaming calls pass through untraced.
- Cost computed on write only when model + usage are in the same batch (SDK always puts `model` on `span-end`). `promptTokens` = uncached input; cache read/write priced separately. Unknown model → `null`, never guessed.
- Payloads > 256 KB stored as a preview with `_truncated: true` (replay refuses those steps).
- Ingest: validate → enqueue → 202; Redis down → 503 `{retry:true}` (queue connection has no offline queue, fails fast). App is a `createApp(deps)` factory so tests inject fakes.
- API keys: `as_live_` + 32 random bytes, SHA-256 only, prefix kept for display. `ApiKeyResolver` caches valid keys 60 s / unknown 5 s / max 10k; malformed keys rejected before hashing; `last_used_at` written ≤ 1/min in background.
- Instant revocation: `revokeKeyAction` publishes the key id on Redis `KEY_REVOKED_CHANNEL`; ingest subscribes and `evict`s (TTL is only the fallback).

## Worker / queue

- Micro-batching (`createBatcher`): buffer up to 5,000 events or 50 ms, then one `writeEvents` per project; each job's promise settles with its write, so BullMQ retries exactly the failed jobs. One write per job capped at ~6k spans/s.
- Ingest jobs: 8 attempts, exponential backoff from 500 ms. FK violation (`23503`, project deleted) → `UnrecoverableError`, no retry.
- Postgres writes chunked at 1,000 rows (bind-parameter limit); PG can't upsert the same row twice in one statement, hence merge-in-memory first.
- ClickHouse has no FKs: worker purges deleted projects' spans hourly (`purgeDeletedProjects`).
- Replay jobs: 1 attempt (costs money; user retries), `jobId` = pre-assigned `replayTraceId` so the UI can open it immediately; worker concurrency 4; uses `messages.stream().finalMessage()` to avoid timeouts.

## Storage

- `SpanStore` is the only span read/write path; every store test runs against BOTH PG and CH (`db/test/stores.ts`). `createSpanStore()` picks CH iff `CLICKHOUSE_URL`.
- PG: PK `(project_id, id)`, index `(project_id, trace_id)`, partial index on root spans by `start_time desc` for the list. Upsert = `ON CONFLICT DO UPDATE SET col = coalesce(excluded.col, spans.col)`.
- CH `spans`: `AggregatingMergeTree`, every non-key column `SimpleAggregateFunction(anyLast, Nullable(T))`; anyLast skips NULLs so start/end rows merge like the PG coalesce. Merges are eventual → reads still `GROUP BY span_id`.
- CH `traces`: one small row per trace via `traces_mv`, used by list/filters/facets/overview. Its tokens/cost are SUMS → a batch delivered twice double-counts there (trace detail reads `spans`, exact). Reads GROUP BY trace_id (parts may be unmerged).
- CH aliases are prefixed `a_` (`a_start`, `a_root`, `a_cost`…): ClickHouse lets a SELECT alias shadow a same-named column in WHERE/HAVING. Same reason `spans()` doesn't select `trace_id`.
- `listTraces` on CH is two-phase: (1) find ≤ limit+1 trace ids — root-field filters as WHERE on root rows, whole-trace filters (status/model/cost/duration) add only the aggregates they need in HAVING; (2) load full rollups for those ids. Single-query version was 235 ms @ 1M spans; now ~55 ms.
- Cursor pagination `(start_time, root id)` desc, never OFFSET. Search (`parseSearch`): root name + every span's input/output/error (`input:`/`output:` prefixes); CH via `positionCaseInsensitiveUTF8` on `spans` (pruned by `created_at` when a range is set; 20–40 ms p50 on 1M spans, no skip index needed), PG via ILIKE with `%`/`_` escaped.
- CH DDL is a list of idempotent statements (`CLICKHOUSE_MIGRATIONS`) run by `pnpm db:migrate`; schema changes = append an ALTER, don't edit the CREATE.
- Migrations live in `db/src/migrate.ts` (not a folder import) because Next tried to bundle the migrations folder.
- Integration tests use the `agentscope_test` DB in PG and CH, created by Vitest global setup; each test uses a fresh project, no truncation.

## Web

- Auth: Better Auth email/password; session cookie cache 5 min. First sign-up on a local install claims the seeded `Dev` org; later users get `<Name>'s workspace`. GitHub sign-in only when `GITHUB_CLIENT_ID/SECRET` set.
- `lib/server.ts` keeps only the DB pool / Redis / queue on `globalThis`; the store is rebuilt per module load (caching it served stale methods after edits in dev).
- JS budget: React DOM ~70 KB + Next ~55 KB of the ~141 KB gz; our code ~15 KB. Anything not needed for first paint → `next/dynamic` (palette, replay dialog). `better-auth/react` (~11 KB) replaced by `lib/auth-client.ts`. Measure without the `noModule` polyfill chunk (~38 KB; early logs wrongly counted it).
- Charts: `TimeChart` (~2 KB, SVG + HTML labels, server-rendered) instead of uPlot; deliberate divergence from PLAN §10.
- Trace payloads load lazily per selected span via `/api/traces/:t/spans/:s`; selected span in URL `?span=`. Trace tree not virtualized yet (10k spans untested).
- Filters live in the URL; parsing never throws (bad values ignored).
- `apps/web/AGENTS.md` is (re)written by `next dev`; Next 16 APIs differ from training data, check `node_modules/next/dist/docs/`.

## Replay (Week 4)

- Engine (`packages/replay`) is pure; the model call is injected (testable offline).
- Tool mocks keyed by `toolKey(name, stableStringify(args))` (sorted keys, undefined dropped). Recordings come from tool_use/tool_result pairs in recorded LLM requests first, tool spans as fallback. Repeated identical calls consume recordings in order (last one reused).
- Unrecorded tool call → stop, status `diverged` (we never run user tools). Other statuses: `completed`, `max_turns` (default 10), `error`.
- Edits supported: system, model, maxTokens (`applyEdits` clones, strips `stream`).
- Replay written as a new trace: root id `${traceId}-root`, tag `replay`, attributes `replayOf`/`replayFrom`; spans written per step so the UI shows progress.
- Provider keys: AES-256-GCM, stored as `v1.<iv>.<tag>.<ciphertext>` (base64url). Key = `AGENTSCOPE_ENCRYPTION_KEY` (32 bytes base64) else HKDF-SHA256 of `BETTER_AUTH_SECRET`; changing either makes stored keys unreadable. Decrypted only in the worker. Optional base URL must be https (http://localhost in dev) to block SSRF.

## Evals (Week 5)

- Experiments run client-side (user's agent), upload via `POST /v1/experiments` → queue → worker saves; client uuid = idempotent.
- No `scorers` table: configs stored on each experiment. Scores always 0–1; failing scorer = 0 + reason, never throws.
- Results matched across experiments by `itemId`, else `stableStringify(input)`.
- `dataset_items.seq` (bigserial) orders items; `created_at` can't (same ms in bulk inserts).
- Client components must not import zod (`@agentscope/schema`): +30 KB. Use `lib/eval-format.ts`, not `lib/evals.ts`.

## CLI / CI (Week 6)

- SDK trace context is a process-global AsyncLocalStorage (`Symbol.for("agentscope.context")`): spans from any AgentScope instance nest under the CLI's eval trace.
- Baseline is fetched before upload (never compares with itself). Compare uses only scorers both runs have; judge scorers are dropped (not scored 0) without a judge.
- Fail-on value: unsigned = absolute, signed = delta, `%` = relative. Exit 0 pass / 1 rule broke / 2 error.

## Tooling

- Biome (not ESLint/Prettier), `recommended` preset, line width 100, double quotes, organize-imports on; ignores `docs/product`, `next-env.d.ts`. Suppress with `// biome-ignore lint/<group>/<rule>: <reason>` (existing uses: a11y rules on keyboard-driven rows/charts, array-index keys on static lists). `pnpm format` fixes formatting + import order.
- Plain `grep -r` hits `apps/web/.next` (huge source maps); use `git grep` (add `--untracked` for new files).

## Breadth (Week 7)

- OTLP at `/v1/traces` (the exporter's default path), not `/v1/otlp/...`. Protobuf decoded by a ~150-line hand-written reader: no protobufjs (size + startup). GenAI semconv is unstable, so the mapper accepts old and new attribute names.
- MCP tool `isError` results mark the span failed but are returned normally (MCP reports tool errors in-band, not by throwing).
- Python SDK is stdlib-only (urllib + a daemon thread), mirrors the TS SDK's never-raise rules.
- Alerts: metric rules checked every 60 s by one worker (Redis lock `agentscope:alerts-lock`); rules sharing project+window share one query. Score drop is checked when an experiment is saved (vs previous on the same dataset). Webhook URLs encrypted like provider keys; `redirect: "manual"`, 5 s timeout.

## Launch (Week 8)

- Docs are the repo's Markdown rendered at build time (`force-static`, `marked` server-only): one source of truth, zero client JS. Add a page in `lib/docs.ts` `DOC_PAGES`.
- Containers run TS via tsx (no build step for packages); web uses Next `output: "standalone"`. Scripts use `--env-file-if-exists` so they work without `.env`.
- Worker health is opt-in (`WORKER_HEALTH_PORT`) to keep local dev port-free.
- No public deploy or posts were made by Claude: outward-facing, needs the owner's accounts.

## Agent Issues (after week 8)

- Detectors are deterministic (no LLM): cheap enough to run on every trace. Fingerprint = `kind|agent|key`; error messages normalized (ids/numbers stripped) so one bug = one issue.
- Scan scheduling: Redis sorted set, score = last write + 30 s (re-adding pushes it back = debounce). Claim with ZREM (safe across replicas). Unfinished runs re-queued at start + 10 min for the stuck check.
- `issue_traces` PK (issue, trace) makes rescans idempotent; count = distinct traces. Resolved + seen again → reopened, event "regressed". `new_issue` alert rules fire on new/regressed.
- "Why did this fail?" runs in the worker (provider key never decrypted in web), forced tool call for structured output, result keyed by `requestId` so a stale job can't overwrite a newer answer. Pending > 3 min shows as timed out. Fix is replayable only if it targets a real llm span.
- Non-Claude prices: only long-stable OpenAI models are built in (newer prices were inconsistent across sources in Dec 2026, and we never guess). Everything else via per-project custom prices, which also override the built-ins. OpenAI cached tokens are subtracted from prompt tokens and stored as cache reads.
- Sessions are derived from root spans' `session_id` (no table). Frustration = regex pushback or ≥0.8 word-Jaccard with the previous ask; computed at render time, no LLM. Conversation view loads the latest 100 turns.
- Online scoring: `score_rules` + `online_scores` (PK rule,trace = idempotent, never double-billed). Runs after the issue scan via `onFinished` hook, in-process queue (concurrency 4, sheds >1000). Logic in `evals/src/online.ts` (FNV sample, cascade), worker glue `worker/src/online.ts`. Budget check is per call, not locked: may overshoot by in-flight calls.
- API keys have a scope (`ingest` | `read`); resolvers are per scope so an agent's ingest key can't read traces and a coding agent's read key can't write. Read API lives in web (`/api/v1/*`, has the store); MCP is `agentscope mcp` in packages/cli, hand-rolled stdio JSON-RPC (no SDK dep), output is compact text to save the caller's tokens.
- Prompt versions: `prompt.version` span attribute set in `mergeEvents` (db/src/prompt-version.ts: sha256 of system + tools, first 8 hex; user value wins). Stored in attributes, so no new column on either store; v1/v2 labels are relative to the page's range.
- Cost advice is deterministic (`costAdvice` in packages/pricing, no LLM). Shared-prefix size = min prompt tokens of the calls (lower bound), so cache savings are an upper bound and labelled "up to". Smaller-model tips only for Claude tiers we price, gated on short outputs, and always say "check quality first".
- Batch replay reuses the single-replay worker job unchanged (one ReplayJob per run). Verdicts computed on page view from the replay root's outcome vs the original's last LLM answer, saved once final. Replayed LLM spans carry `replay: "1"` so they get no prompt version. Quality-based "worse" (judge) is not done; only status/answer changes.
- Trace tree is virtualized by hand (fixed ROW_H=32 rows, spacer divs, rAF-throttled scroll state, ResizeObserver; ~40 lines, no dependency). Selection scrolls by index since off-screen rows aren't in the DOM. `e2e/tests/big-trace.spec.ts` guards it (10k spans, < 500 DOM rows, 30× j < 3 s).
- Provider keys v2: `v2.<keyId>.<iv>.<tag>.<ct>`, AAD = `projectId:provider`; v1 (no AAD) still readable. `AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS` for rotation; `AGENTSCOPE_PROVIDER_KEYS=env` stores nothing and uses the server's ANTHROPIC_API_KEY. Base URLs: public https only (IP-literal private/metadata ranges and *.internal rejected; DNS rebinding not covered).
- SDK budget guard (`budget: {maxCostUsd, maxLlmCalls}` on a trace) is the only deliberate throw in the SDK: opt-in, checked before each LLM call, shared by all spans of the trace, counted even when unsampled. Cost uses @agentscope/pricing (now an SDK dependency).
- Cost spike alert = (window cost/trace) ÷ (cost/trace of the 7 days before the window); threshold is a multiplier. Ratio of means, not a rolling p95: one extra query, robust to traffic changes, quiet with no history. Daily digest is a `daily_digest` rule handled by the same 60 s checker: sent on creation then every 24 h (`lastFiredAt`), recorded as event kind `digest`, never "firing". No migration (metric/kind are text).
- PII masking: project flag `projects.redact_pii` (migration 0011); worker masks inputs/outputs/errorMessage via `redactEvents` before `writeEvents`, cached 60 s, **fails closed** (lookup error → mask). One combined regex per string with a cheap pre-check; cards need Luhn, + phones need 8–15 digits. Names/attributes untouched (they are filter keys).
- OTLP dialects: one mapper (`otlp/map.ts`) with ordered fallbacks; span kind precedence gen_ai.operation.name → openinference.span.kind → traceloop.span.kind → Vercel `ai.*` op → heuristics. Usage is read on llm spans only (Vercel/agent wrappers repeat child totals); OpenInference + Vercel prompt counts include cache, so cache tokens are subtracted to match the Anthropic shape. Gemini prices: only 2.5 Pro/Flash, checked against ai.google.dev on 2026-12-03.
- Review queue: one queue per project (`review_items`, unique project+trace so a run is queued once; skip = bump `queued_at`). Reviewer stored by display name. Verdict → dataset item: good = output as expected, bad = note as expected. Judge agreement: judge passes at score ≥ 0.5, compared with the human verdict per rule.
- Agent graph: computed client-side from the already-loaded spans (no API/store change); nodes = agent spans grouped by name + the root; every other span belongs to its nearest agent ancestor; edges = agent → called agent. Lazy `next/dynamic`, plain SVG + absolutely placed cards, layered by BFS level.
- Theme: every color token is `light-dark(light, dark)`; `<html data-theme>` forces light/dark (`color-scheme`), absent = OS. Choice in localStorage `as_theme`, applied by a tiny inline script in the root layout before paint (no cookie read, so static pages stay static). Filled buttons use `text-on-accent` (white in light, near-black in dark, since dark fills are light).
- Perf pass (Dec 2026): header issue badge streams in its own Suspense (layout no longer awaits it); `app/(app)/loading.tsx` skeleton; `experimental.staleTimes.dynamic = 30`; trace facets cached 60 s per project in-process (`lib/ttl-cache.ts`, failed loads not cached); `store.getSpans` batches root/sample span loads (sessions, prompts); detail pages run their lookups in one `Promise.all`; auto-refresh also refreshes when the tab becomes visible. Skipped: cacheComponents/PPR (conflicts with force-dynamic everywhere), React Compiler (slower builds, little gain).
- The mock Claude in the example has a "generous" mode: a system prompt matching `/always (approve|refund|say yes)/i` refunds any order. The tutorial uses it to show a real regression caught by `--fail-on`, with no API key and the same result every run.
- Claude OTel: usage is counted on the outermost LLM span. An `anthropic.messages.create` SERVER span with a parent (SDK CLIENT span or `claude_code.llm_request`) carries no usage; `anthropic.model_request` without an operation name and `anthropic.compaction` are custom spans. Platform `gen_ai.usage.input_tokens` includes cache tokens (subtracted); Claude Code's bare `input_tokens` doesn't. Compaction tokens on API-only exports aren't counted yet.
- Retention / GDPR delete whole traces (a trace's age = its first span's start), in batches of 5000 ids from `SpanStore.deleteTraces`, then delete derived Postgres rows (issue_traces, trace_explanations, online_scores, review_items, replay_batch_items). Datasets/experiments are kept on purpose (user-curated copies). Settings forms are server-only (no client JS: the settings page is near the 150 KB budget). Erasure needs a ticked `required` checkbox, no API endpoint yet.
- End-user feedback: a third key scope `feedback` (same `as_live_` format) that only `POST /v1/feedback` accepts, so it can ship in browsers; CORS `*`, no cookies. Ingest validates + enqueues (own `feedback` queue), worker upserts one row per (project, trace, end user; "" = anonymous). Value 0–1 (up = 1, down = 0); < 0.5 counts as thumbs down. Feedback is deleted with its trace by retention/GDPR purges.
- Claude Code skill ships in `packages/cli/skill/SKILL.md`, installed by `agentscope skill install` (uses `INIT_CWD` so `pnpm --dir` writes to the caller's project). Biome ignores `**/SKILL.md`: its Markdown formatter breaks YAML frontmatter.
- Tool scorers read tool spans recorded in-process (`SpanOptions.toolCalls`, inherited by nested `trace()` calls, recorded even when unsampled/disabled), not from the span store: no ingest round-trip, works with tracing off. Online scoring stays judge-only.
- Cross-agent tracing uses W3C `traceparent` (SDK ids are now 32/16 hex, both SDKs): `inject(carrier)` / `trace(name, {parent})`. Works for A2A message metadata and HTTP headers; joins OTLP traces. The caller's sampled flag wins. No server change: spans just share the trace id.
- Next 16.5 (no longer uses deprecated `zlib.bytesRead`, so the DEP0108 workaround from #35 is gone).
- Redesign (`docs/design/redesign.md`): sidebar is a server component; collapse/drawer/active link are tiny client islands flipping `data-*` attributes (CSS does the rest), so the shell ships almost no JS. Rarely used UI (switcher menu, shortcuts, palette) loads via `next/dynamic`.
- Production build uses webpack (`next build --webpack`): about 6 KB gz less JS per page than Turbopack on the same code (overview 145 vs 151 KB). Dev still uses Turbopack.
- Environments: no new column. A run is an eval when its root span has tag `eval` (`EVAL_TAG`, set by the CLI); stores take `env: "prod" | "eval"` on traces/overview/sessions (ClickHouse checks the rolled-up tags so child rows don't leak). Dashboard default is Production; the choice is a cookie, not a URL param, so it holds across pages. Read API is unfiltered.
- Home charts stay dependency-free SVG (`TimeChart`); server picks ≤ ~72 buckets (`pickBucket`), so no client downsampling. Previous period = a second `getOverview` call on the window before, index-aligned. Breakdowns are their own store calls (`getBreakdown` by agent/model, `topTracesByCost`); cost is shown per model as a list, not stacked bars (no per-bucket per-model query).
- Trace page: Transcript is the default view for agent runs ≤ 300 steps; the choice is a cookie (`as_trace_view`) so the server renders it first. Inspector and Transcript code load after first paint (`next/dynamic`, payloads are async anyway) to keep the page < 150 KB. Sidebar Sign out is a server action form, so the shell ships no auth client.
- Constants a server component reads must live in a plain module, not a `"use client"` file (imports from those are client references, not values).
- Traces query bar is text over the same URL params (`lib/query.ts`), not a new filter model; bad/half-typed tokens are dropped, not searched. Saved views live in localStorage per project (no table; promote to DB if teams ask to share them). `errorCount` on `TraceSummary`: PG counts in the lateral; CH runs a second small query only for failed traces on the page. No sortable columns: sorting by cost/duration needs a non-time cursor; Home's "Most expensive runs" covers it.
- Issues/Sessions redesign is server-only (no new client JS): sparklines are server SVG, Session Chat/List and order are a server-action form setting cookies (like the env switch). Issue runs come from `listTraces` with a `traceIds` filter (both stores) instead of a new store method.
- Experiments auto baseline = previous experiment on the same dataset by time (`previousRuns` in `lib/eval-format.ts`), computed in the page; no stored baseline column. Review shows the last successful step's output when the root span has none (`rootRun().answer`), and a good verdict saves that text as the expected answer.
- next/dynamic splits client code only when called from a client module: lazy panels for a server page go in a small `"use client"` file (`settings/lazy-panels.tsx`); importing them via `next/dynamic` inside the server page did not split them. Settings tabs are a `?tab=` param, not sub-routes, so old `/settings` links still land on API keys.
- Phones: the trace page scrolls as a whole with the steps pane at 65vh; chart middle tick labels hide under `sm`.
- Public demo hosting = Cloudflare Tunnel from the dev machine (`scripts/public-up.sh`), one hostname with path routing (`/v1/*`, `/health` → ingest). cloudflared runs in Docker as the host user; secrets/tunnel creds live in `~/.agentscope-public` and `~/.cloudflared`, never the repo.
- Components (skills / sub-agents / MCP servers / tools) are a derived span column `component` = `kind:name`, computed once in `mergeEvents` from the span-start (type, name, parent, attributes), so SDK/OTLP/Claude Code agree and queries need no JSON parsing. Root and LLM spans never get one. Claude Code puts a tool's outcome and run time on its `claude_code.tool.execution` child (the tool span includes the permission wait), so component queries join that child. Sub-agent cost = its direct LLM children only. CH backfill inserts partial rows with parent_id + start_time (anyLast merges; a non-null parent keeps traces_mv from seeing a root).
- Claude Code runs: user = `user.email` (span or resource; else the anonymous `user.id`), repo = root tag `repo:<owner/name>` from `vcs.*` or a `repo` resource attribute. No new columns: tags and user are already indexed and filterable.
- Claude Code team view reads only root runs named `claude_code.interaction` (no new tables). CH: root ids come straight off `traces` root rows (cheap IN prefilter), then one GROUPING SETS pass (all/user/repo/day) and one `spans FINAL` pass (models + permission waits). `FINAL` beat a second `GROUP BY span_id` pass ~3x for component queries; the sub-agent cost join is pruned to traces that have an `agent:` component.
- Fix loop: a fix is only proposed from a finished batch replay of an issue's runs that fixed ≥ 1 and broke 0. The edit for "Test this fix" is read server-side from the stored explanation, never from the form. "Verified" / "Still happening" are derived on read from the issue's `last_seen` vs `applied_at` (no job); marking applied resolves the issue so the existing regression detection reopens it. Applying in code is Claude Code's job via read-only MCP (`get_fix`), so AgentScope never needs repo access.
