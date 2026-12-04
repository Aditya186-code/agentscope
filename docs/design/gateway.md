# AgentScope Gateway: design plan

Status: proposal (Dec 2026). Not built yet. When work starts, add the tasks to `ROADMAP.md` and one line each to `docs/context/INDEX.md` and `decisions.md`.

The gateway is an optional proxy inside AgentScope. An app changes one setting (its provider base URL) and every model call shows up as a trace. No SDK is needed. Later phases add budgets, caching, fallback and a firewall. The gateway sends the same span events onto the same ingest queue as the SDK, so traces, issues, sessions, replay and evals work without changes.

## 1. Goals and non-goals

**Goals**

- Phase 1: pass-through proxy for the Anthropic Messages API, then OpenAI (Chat Completions + Responses). Streaming passes through byte for byte. Every call is recorded as an `llm` span.
- Overhead under **10 ms p99** on top of provider time, measured on time to first byte (TTFB).
- Recording must never fail or slow the user's request: catch the error, count it, drop the record. This is the same rule the SDK follows.
- Provider keys are never logged or stored in plaintext.
- Phases 2–4: per-customer budgets and blocking, then exact-match caching and fallback, then firewall rules that reuse online-scoring rules.

**Non-goals**

- Translating between providers (LiteLLM-style "call Claude with the OpenAI format"). Fallback stays inside one wire format.
- Semantic (embedding) cache. Load balancing across many keys. A hosted multi-region edge.
- Recording batch, files or models endpoints. These are proxied but not recorded.
- Replacing the SDK. The SDK still gives agent/tool spans; the gateway only sees model calls.

## 2. How a request flows

```
app (Anthropic SDK, base URL = https://host/gw/anthropic)
  │ POST /gw/anthropic/v1/messages   x-api-key: as_live_… (gateway key)
  ▼
apps/gateway (Hono on Node, own process)
  1. auth: resolve the key from the in-memory cache (scope "gateway") → projectId   ~0.05 ms
  2. settings + provider key: in-memory cache (30 s TTL, Redis pub/sub invalidation)
  3. [phase 2] budget check: in-memory "blocked" set, no network
  4. build upstream headers (allowlist, swap credentials, strip x-agentscope-*)
  5. undici Pool (keep-alive, pre-warmed) → api.anthropic.com/v1/messages
     the request body streams upstream while its chunks are kept for recording
  6. response: status + headers copied, body piped untouched to the client
     chunks are also kept (by reference) for the recorder
  ── after the response ends (setImmediate, off the hot path) ──
  7. recorder: parse the kept request + SSE/JSON → span-start + span-end events
  8. in-process batch (1 s / 100 events, cap 10k) → BullMQ `ingest` queue (IngestJob)
  ▼
apps/worker (unchanged): PII masking, cost, write spans, issues, online scoring
```

The gateway writes straight to the ingest queue with the existing `IngestJob` type. It does not call `POST /v1/ingest` over HTTP. This saves a hop, and the gateway already has a trusted `projectId`.

URL scheme: `/gw/<provider>/<upstream path>`. For example, `/gw/anthropic/v1/messages` goes to `https://api.anthropic.com/v1/messages`. Paths we don't record (`/v1/messages/count_tokens`, `/v1/models`, `/v1/messages/batches`, `/v1/files`) are proxied without recording. Unknown providers return 404.

## 3. Auth and key handling

Two modes, chosen per request:

| Mode                              | What the app sends                                                                                    | Provider key comes from                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Stored** (default, one env var) | `ANTHROPIC_API_KEY=as_live_…` (the SDK sends it as `x-api-key`; OpenAI sends `Authorization: Bearer`) | `provider_keys` row for the project, decrypted by the gateway |
| **Pass-through**                  | Its real provider key as usual + `x-agentscope-key: as_live_…`                                        | The request itself; forwarded and never stored                |

- Rule: if `x-agentscope-key` is present, use pass-through mode. Otherwise the provider credential header must be an `as_live_` key. A request with only a provider key and no AgentScope key gets a 401 with an Anthropic-shaped error body. Industry practice is the same: Helicone uses `Helicone-Auth` plus the provider key ([docs](https://docs.helicone.ai/integrations/anthropic/javascript)), Portkey uses `x-portkey-api-key` plus a stored "provider/virtual key" ([headers](https://portkey.ai/docs/api-reference/inference-api/headers)), and Cloudflare uses `cf-aig-authorization` plus stored BYOK keys ([auth](https://developers.cloudflare.com/ai-gateway/configuration/authentication/)).
- **New key scope `gateway`** (`ApiKeyScope = "ingest" | "read" | "feedback" | "gateway"`). Scope is a text column, so no migration is needed. It uses the same `as_live_` format, SHA-256 storage, `ApiKeyResolver` cache and Redis revocation channel. In stored mode a gateway key can spend provider money, so it is kept apart from ingest keys. An ingest key leaked in a browser must not be able to call Claude.
- **Stored provider keys** use the existing `provider_keys` table (AES-256-GCM, v2 AAD `projectId:provider`). Add `"openai"` to `provider`. The gateway becomes the **second process allowed to decrypt** them, after the worker. Record this in decisions.md. Decrypted keys live only in an in-memory map (60 s TTL, evicted on the same pub/sub channel when a key changes). They are never logged, never put in spans, never in error messages, and never sent to Redis.
- Logging: one logger with a header denylist (`authorization`, `x-api-key`, `x-agentscope-key`, `cookie`, `proxy-authorization`). A test asserts that no captured log line or recorded event contains the key strings.
- Claude Code works too: `ANTHROPIC_BASE_URL=https://host/gw/anthropic`, `ANTHROPIC_API_KEY=as_live_…`, and `ANTHROPIC_CUSTOM_HEADERS` for the `x-agentscope-*` headers.

## 4. Headers

**Request headers we read** (all stripped before the call goes upstream). Names follow Helicone's `Helicone-User-Id` / `Helicone-Session-Id` / `Helicone-Property-*` ([directory](https://docs.helicone.ai/helicone-headers/header-directory)) and Portkey's `x-portkey-*` style, mapped to our span fields:

| Header                                                           | Maps to                                                                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `x-agentscope-key`                                               | pass-through auth (above)                                                                                                                  |
| `traceparent` (W3C)                                              | `traceId` + `parentId`: the call nests under the caller's SDK/OTel span (already supported)                                                |
| `x-agentscope-trace-id`                                          | group several calls into one trace without the SDK (see open questions)                                                                    |
| `x-agentscope-session-id`                                        | `sessionId` (Sessions page works)                                                                                                          |
| `x-agentscope-user-id`                                           | `userId`; also the budget subject in phase 2 (≈ LiteLLM's customer/end-user id, [docs](https://docs.litellm.ai/docs/proxy/customers))      |
| `x-agentscope-agent`                                             | span name prefix / agent name (issue fingerprints use it)                                                                                  |
| `x-agentscope-tags`                                              | comma list → `tags` (max 50)                                                                                                               |
| `x-agentscope-property-<name>`                                   | `attributes[<name>]`                                                                                                                       |
| `x-agentscope-record: off`                                       | proxy without recording (for sensitive calls)                                                                                              |
| `x-agentscope-cache: on\|off\|refresh`, `x-agentscope-cache-ttl` | phase 3 (like `cf-aig-cache-ttl` / `cf-aig-skip-cache`, [CF caching](https://developers.cloudflare.com/ai-gateway/configuration/caching/)) |

**Forwarded unchanged** (Anthropic): `anthropic-version`, `anthropic-beta`, `anthropic-workspace-id`, `content-type`, `accept`, `accept-encoding`, `user-agent`, `x-stainless-*`, `idempotency-key`. Anything else not hop-by-hop is also forwarded, so new provider headers keep working. Dropped: `host`, `connection`, `keep-alive`, `transfer-encoding`, `te`, `upgrade`, `proxy-*`, every `x-agentscope-*`, and in stored mode the incoming `x-api-key`/`authorization`, which is replaced by the real key.

**Response headers returned unchanged**: `request-id`, `anthropic-organization-id`, `anthropic-workspace-id`, all `anthropic-ratelimit-*` and `anthropic-priority-*`, `retry-after`, `content-type`, `content-encoding` ([response headers](https://platform.claude.com/docs/en/api/overview), [rate-limit headers](https://platform.claude.com/docs/en/api/rate-limits)). Rate limiting and retries in the app keep working because nothing is rewritten. **Added**: `x-agentscope-trace-id`, `x-agentscope-span-id`, `x-agentscope-cache: HIT|MISS` (phase 3), and `Server-Timing: agentscope;dur=<overhead ms>`.

## 5. Streaming capture

Anthropic streams SSE: `message_start` (Message with empty content + input usage), then per block `content_block_start` / `content_block_delta` (`text_delta`, `input_json_delta`, `thinking_delta`, `signature_delta`) / `content_block_stop`, then `message_delta` (stop_reason; **usage is cumulative**) and `message_stop`. `ping` events can appear anywhere, and `event: error` (e.g. `overloaded_error`) can arrive after a 200 ([streaming docs](https://platform.claude.com/docs/en/build-with-claude/streaming)).

Design (byte for byte, nothing parsed on the hot path):

1. Upstream call via `undici.request` (not `fetch`, which decompresses automatically), so the bytes we pass on are exactly what the provider sent, compressed or not.
2. The response body is piped to the client with no re-encoding and no added buffering. Each chunk is flushed as it arrives. We set `X-Accel-Buffering: no` for nginx-style proxies in front.
3. A side tap keeps **references** to chunks (no copy). The head is capped at 2 MB. A rolling 64 KB **tail** is always kept, so the final `message_delta` usage survives even when the head is truncated.
4. After the stream ends, aborts or errors, a `setImmediate` job decompresses if needed (zlib, off path) and runs an incremental SSE parser. It rebuilds the final message (`content` blocks, `stop_reason`, usage from `message_start` + the last `message_delta`) and emits events. If the head was truncated, output is marked `_truncated: true`, as `truncatePayload` already does.
5. **Client disconnects**: abort the upstream request at once so the user stops paying. Record the partial output with status `error` and message `client_aborted`.
6. If the recorder throws, a counter is increased and one warning is logged per error type. The user's response is already done.

`tee()` is avoided on purpose: a slow reader on one branch makes the other branch buffer without limit. Holding chunk references until the end costs memory only up to the cap.

The request body is handled the same way. It streams upstream as it arrives, and chunks are kept (capped at 2 MB; larger inputs are recorded as a preview with `_truncated`). Phase 1 therefore never waits for the full body or runs `JSON.parse` before going upstream. Phases 3–4 need the full body, but only when caching or firewall is turned on.

## 6. Span mapping

One call = one `llm` span, with the **same shape the SDK's `wrapAnthropic` produces**, so replay, prompt versions, cost advice and issue detectors work unchanged:

| Span field                    | Value                                                                                                                                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                          | 16-hex random; `traceId` from `traceparent` / `x-agentscope-trace-id` / new 32-hex                                                                                                                             |
| `parentId`                    | from `traceparent`, else `null` (the call is a root)                                                                                                                                                           |
| `name`                        | `anthropic.messages.create` (OpenAI: `openai.chat.completions.create` / `openai.responses.create`)                                                                                                             |
| `type`, `provider`            | `llm`, `anthropic` / `openai`                                                                                                                                                                                  |
| `input`                       | the parsed request body (full params, as replay needs; `applyEdits` already strips `stream`)                                                                                                                   |
| `output`                      | `{ content, stop_reason }` (stream rebuilt, or the JSON body)                                                                                                                                                  |
| `model`                       | the response `model` (falls back to the request's)                                                                                                                                                             |
| `usage`                       | `input_tokens→promptTokens`, `output_tokens→completionTokens`, `cache_read_input_tokens→cacheReadTokens`, `cache_creation_input_tokens→cacheWriteTokens`. OpenAI: reuse `openaiUsage`                          |
| `status`, `errorMessage`      | `error` for non-2xx, a mid-stream `event: error`, or an abort; message = provider `error.type: message`                                                                                                        |
| `sessionId`, `userId`, `tags` | from headers; tags always include `gateway`                                                                                                                                                                    |
| `attributes`                  | `gateway: "1"`, `gateway.request_id` (provider `request-id`), `gateway.status`, `gateway.overhead_ms`, `gateway.ttfb_ms`, later `gateway.cache`, `gateway.attempt`, `gateway.fallback_from`, `gateway.blocked` |

Start and end events go in the same batch, so cost is computed on write (decisions.md: model + usage in one batch). PII masking and retention apply in the worker as today.

## 7. Phase designs

### Phase 1: pass-through + streaming + recording

Anthropic first: all features above, the Settings → Gateway tab, and a bench. Then OpenAI: `/gw/openai/v1/chat/completions` and `/v1/responses`. Chat Completions streams only send usage when the client sets `stream_options.include_usage`. We do **not** change the request (see open questions). Without it, usage is recorded as unknown and cost stays `null`, because we never guess.

**Done when:** an unmodified Anthropic SDK app (stream and non-stream) and Claude Code produce correct traces, the client bytes equal the upstream bytes in tests, and the bench shows p99 overhead under 10 ms.

### Phase 2: per-customer budgets and blocking

- Budgets: project-wide, per user (`x-agentscope-user-id`), and a default per-user budget. Each has a period (day/month, UTC), a USD limit, and an action (`block` or `alert`). These match LiteLLM's key/customer budgets with a reset period ([virtual keys](https://docs.litellm.ai/docs/proxy/virtual_keys)).
- Spend: after each recorded call, the gateway's recorder runs `HINCRBYFLOAT agentscope:gw:spend:<project>:<period>` with the user and the cost (computed with `@agentscope/pricing` + project custom prices). This happens off path. When a limit is crossed, the subject is added to a Redis set and published.
- Hot path: an **in-memory blocked set** per process, filled by pub/sub plus a 5 s resync. There is no Redis round trip per request. We accept overshoot by in-flight calls, as with online scoring's budget (decisions.md).
- Blocked response: `429` with an Anthropic-shaped body `{"type":"error","error":{"type":"rate_limit_error","message":"AgentScope budget exceeded for user …"}}`, plus `x-agentscope-blocked: budget` and `x-should-retry: false`. The Stainless-generated Anthropic/OpenAI SDKs check that header; verify this in the SDK source before relying on it. Otherwise the SDK retries twice for nothing. No `retry-after`, the same as Anthropic's own spend-cap 429.
- Blocked calls are recorded as an error span with `gateway.blocked=budget` (no provider call, cost 0), so they show up in traces and alerts.
- Optional per-user RPM: a Redis token bucket. This is the only budget feature with a per-request Redis call (~0.3 ms), and only when it is turned on.
- Truth stays in the spans. A nightly worker job rebuilds the Redis counters from `store` cost-by-user. The new store method is implemented in both stores and benched.

### Phase 3: caching + fallback

**Cache** (exact match, opt-in per project or per request):

- Key = `sha256(projectId, provider, path, anthropic-version, anthropic-beta, sha256(provider credential) in pass-through mode, raw body bytes)`. Cloudflare hashes the same parts ([caching](https://developers.cloudflare.com/ai-gateway/configuration/caching/)). We hash raw bytes rather than canonical JSON: it is cheaper, and SDKs send stable key order. `stream: true` and `false` are different entries.
- Value = the raw upstream response bytes + selected headers, in Redis with a TTL (default 1 h, max 30 d), only for `200` + complete stream, 1 MB cap. A hit replays the exact bytes. Streams come back at full speed.
- Hit → span with `gateway.cache=hit`, usage zero (cost 0), and `gateway.saved_usd` from the original. The Home "spend less" card can show savings. Docs point users to Anthropic prompt caching first; our cache is for repeated identical calls such as evals and tests.
- Two identical requests at the same time can both miss. That is fine (CF has the same caveat).

**Fallback** (per project, ordered chain, Portkey-style `targets` + `on_status_codes` ([fallbacks](https://portkey.ai/docs/product/ai-gateway/fallbacks))):

- Triggers: `429`, `500`, `502`, `503`, `529`, and connect/TTFB timeouts, **only before the first response byte reaches the client**. Once streaming has started there is no fallback (bytes can't be taken back). A mid-stream `overloaded_error` goes to the client as is.
- Targets use the same wire format: a different model, or the same provider via another key or base URL (e.g. a second Anthropic workspace key). Cross-provider fallback is out of scope (it needs translation).
- `retry-after` is respected (capped at 2 s, else move to the next target). Each attempt gets its own span (`gateway.attempt=n`, `gateway.fallback_from=<model>`), so a run's trace shows the failover. Changing the model changes the request body, so phase 3 parses the body when fallback is on.

### Phase 4: firewall rules (reusing online scoring)

- `score_rules` grows `target` (`trace` = today's online scoring | `gateway_input` | `gateway_output`) and `action` (`observe` | `block`), plus a `kind`: `judge` (today's rubric + model) or cheap deterministic checks (`pii` using `redactPii`'s detector, `regex`, `max_tokens`, `model_allowlist`, `tool_denylist`).
- Deterministic input rules run inline, after the body is parsed (< 1 ms for typical bodies; costs only when enabled).
- `judge` rules on the gateway are **observe-only by default**. They run after the response, through the existing online-scoring path (sampling, cheap-then-escalate cascade, monthly budget). Blocking on a judge adds a full LLM call (hundreds of ms). It is allowed only for `gateway_input` on non-stream requests, and the UI shows the latency warning.
- Output blocking doesn't fit byte-for-byte streaming. For streams, `gateway_output` rules can only observe; for non-stream responses they can replace the body with a 400.
- Block response: `400` `invalid_request_error`-shaped, `x-agentscope-blocked: firewall:<rule id>`, `x-should-retry: false`, plus an error span. Blocked inputs can go to the review queue.

## 8. Failure modes

| Failure                         | Behaviour                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Redis down                      | Proxying continues. Recording is dropped (counted), cache bypassed, budget set frozen at its last state (fail open; `fail_closed` option per project). |
| Postgres down                   | Cached keys/settings keep working; unknown keys → 503 `api_error`-shaped (not 401, so the app retries).                                                |
| Provider error / timeout        | Status, headers and body passed through untouched; recorded as an error span.                                                                          |
| Client disconnects              | Upstream aborted; partial span recorded (`client_aborted`).                                                                                            |
| Recorder / parser bug           | Caught; counter + one warning per type; response unaffected.                                                                                           |
| Provider key can't be decrypted | 500 `api_error` "AgentScope could not read the stored provider key", with no key details.                                                              |
| Gateway restart                 | Graceful drain: stop accepting, let open streams finish (≤ 10 min), flush the batch buffer.                                                            |
| Huge bodies                     | Proxied; recording keeps head + tail previews (`_truncated`).                                                                                          |
| Malformed JSON                  | Forwarded anyway (the provider returns the 400); recorded with the raw preview.                                                                        |

## 9. Latency budget and measurement

Target: overhead ≤ 10 ms p99 on TTFB and on total time (excluding provider time). Expected spend: auth + settings lookup < 0.1 ms (memory), header rewrite < 0.1 ms, budget check < 0.01 ms, connection from a warm keep-alive pool (no TLS handshake: that alone would be 20–50 ms, which is why the pool is pre-warmed at boot and kept alive), Node stream piping ~0.2–1 ms. GC pauses are the main p99 risk: no per-chunk allocation on the hot path.

- **`bench/gateway.ts`** (`pnpm bench:gateway`): starts a local **mock Anthropic** server (fixed 200 ms TTFB, SSE at a set token rate, random chunk boundaries, no real keys, no billing). It runs the same load (e.g. 200 concurrent, 50k requests, stream + non-stream) **direct vs via the gateway**, reports p50/p95/p99 of the TTFB and total-time deltas, and checks byte equality on a sample. It fails if p99 overhead > 10 ms. Redis is up so the recorder runs under load.
- In production every response carries `Server-Timing: agentscope;dur=…` (time from request arrival to upstream request sent, plus time from first upstream byte to first byte written). It is also stored as `gateway.overhead_ms`, so the Gateway tab can show p50/p99 overhead from real traffic.
- If the Hono Node adapter adds > 1 ms on streams, the proxy route drops to a plain `node:http` handler with `stream.pipeline`. Hono keeps `/health`.

## 10. Data model changes

- `api_keys.scope`: add `"gateway"` (type only).
- `provider_keys.provider`: allow `"openai"` (type + UI). One key per (project, provider) stays the rule; extra fallback keys go in `gateway_targets`.
- New `gateway_settings` (PK `project_id`): `enabled`, `record_bodies` (bool; off = metadata + usage only), `cache_enabled`, `cache_ttl_s`, `budget_fail_closed`, `updated_at`.
- New `gateway_budgets`: `id`, `project_id`, `subject_kind` (`project` | `user` | `user_default`), `subject` (user id or null), `period` (`day` | `month`), `limit_usd`, `action` (`block` | `alert`), `created_at`. Unique on (project, subject_kind, subject, period).
- New `gateway_targets` (phase 3): `id`, `project_id`, `position`, `provider`, `model` (nullable = same), `encrypted_key` (nullable = project key, same AES-GCM scheme), `base_url` (validated by `validateBaseUrl`), `on_status` int[].
- `score_rules` (phase 4): `target`, `action`, `kind`, `config` jsonb.
- Spans: **no schema change**. Everything goes into existing fields + `attributes` (as prompt versions and environments already do).
- Redis: `agentscope:gw:spend:*` hashes, `agentscope:gw:blocked:<project>` set + channel, `agentscope:gw:cache:<hash>`, and a settings-changed channel.

## 11. Dashboard changes

- **Settings → Gateway tab** (`tabs.ts` + lazy panel; server forms where possible, to stay under the 150 KB budget). It contains the endpoint URL with copy snippets (Anthropic SDK TS/Python env vars, Claude Code env vars, OpenAI), "Create gateway key" (scope `gateway`), key mode explainer (stored vs pass-through, linking the Model provider tab), record-bodies toggle, budgets table (phase 2), cache + fallback chain (phase 3), and a link to firewall rules in Online scoring (phase 4). It also shows 24 h stats: requests, error rate, p50/p99 overhead, cache hit rate, and blocked count, read from Redis per-minute counters the gateway writes.
- Traces: `tag:gateway` filter works today. The inspector shows a small "via gateway" row (request id, overhead, cache, attempt), read from attributes.
- Alerts: new metric `gateway_blocked` and a budget threshold action `alert`, which reuses the alert delivery code.
- Home: none in phase 1. In phase 3 the spend-less card adds "saved by cache".

## 12. Testing plan

- **Unit (Vitest, pure modules in `apps/gateway/src`)**: header filter (allowlist/denylist, credential swap), SSE parser (events split across any chunk boundary, `ping`, mid-stream `error`, cumulative usage, thinking/signature/tool JSON deltas), span mapping vs `wrapAnthropic` output (same shape), cache key, budget decide, fallback decision (only before the first byte).
- **App tests**: `createGateway(deps)` factory with an injected upstream (a local mock server), key resolver, enqueue, clock. These cover byte-for-byte equality on stream and non-stream with random chunking and gzip, abort propagation (upstream sees the abort), Redis/enqueue throwing still returning 200 with the same bytes, revoked key → 401 after the pub/sub evict, and **secret tests** (the provider key and gateway key never appear in captured logs, recorded events or error bodies).
- **DB tests** for new tables and the cost-by-user store method via `makeStores()`.
- **Bench**: `pnpm bench:gateway` (above), run before each phase is merged.
- **E2E (one Playwright flow)**: create a gateway key in Settings → Gateway, send a streamed call through the gateway to the mock upstream, and see the trace with usage. There are no real provider calls anywhere in the tests.

## 13. Open questions

1. Calls with only `x-agentscope-trace-id` (no `traceparent`) form a trace with several root spans. Do list/session views handle that, or should the gateway emit a synthetic root (`gateway.run`, id derived from the trace id)?
2. Should the OpenAI streaming path inject `stream_options.include_usage`? That gets usage and cost, but adds a final chunk the client didn't ask for, so the response is no longer byte for byte. Proposal: off by default, a per-project toggle.
3. Is the budget subject only `user-id`, or also a separate customer/org id (LiteLLM has customer org + member)? Start with user only.
4. Should a recorded gateway call be replayable when the project is in pass-through mode (no stored key)? Replay needs a stored key; the UI should say so.
5. Deployment: same host behind the tunnel with path routing `/gw/*`, or a separate hostname? The gateway carries money-spending traffic, so a separate scaling unit is right; the hostname is a deploy detail.
6. Recording bodies by default: on (best debugging, matches the SDK) or off for privacy-sensitive teams? Proposal: on, with PII masking available, plus `x-agentscope-record: off` per call.

## 14. Competitive notes

- **Helicone** ([headers](https://docs.helicone.ai/helicone-headers/header-directory)): proxy + `Helicone-Auth`, user/session/property headers, cache and retry headers, rate-limit policies. **Portkey** ([headers](https://portkey.ai/docs/api-reference/inference-api/headers), [fallbacks](https://portkey.ai/docs/product/ai-gateway/fallbacks)): configs with fallback/loadbalance targets, `on_status_codes`, trace ids, metadata `_user`. **LiteLLM proxy** ([virtual keys](https://docs.litellm.ai/docs/proxy/virtual_keys), [customers](https://docs.litellm.ai/docs/proxy/customers)): virtual keys with `max_budget`/`budget_duration`/tpm/rpm, customer budgets, 100+ providers via translation. **Cloudflare AI Gateway** ([caching](https://developers.cloudflare.com/ai-gateway/configuration/caching/), [auth](https://developers.cloudflare.com/ai-gateway/configuration/authentication/)): edge proxy, hashed cache key over provider + endpoint + model + auth + body, `cf-aig-*` headers, BYOK.
- All of these record **flat request logs**. Our differences come from the rest of AgentScope:
  - **Calls join agent traces** through `traceparent`. Gateway spans sit inside the SDK/OTel agent tree, so issues ("tool loop", "stuck run", error clusters) and the agent graph cover them too. Without the SDK, sessions still work from one header.
  - **Replay and datasets for free**: the full request is recorded in the SDK's shape, so "replay from this step", batch replay and "add to dataset" work on gateway traffic on day one. Other gateways log calls; we can re-run them.
  - **Evals on live traffic**: online scoring, the review queue and judge agreement apply to gateway calls. Phase 4 firewall rules reuse the same rubrics, so "what we score" and "what we block" are one rule list.
  - **Blocks are traces**: a budget or firewall block is an error span (with the user and session). Alerts, issues and the review queue see it, instead of it living only in a gateway log.
  - **Narrow on purpose**: two wire formats (Anthropic, OpenAI) done well, byte-for-byte streaming, exact cache, no translation layer. We don't chase LiteLLM's provider count.
