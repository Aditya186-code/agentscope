# Week 1 · Days 4–5 — SDK, example agent, first dashboard

**Goal:** run a real agent and see its traces in a browser.

## Day 4 — SDK + example agent

- [x] `@agentscope/sdk` (`packages/sdk-ts`): `new AgentScope()`, `trace()`, `span()`, `startSpan()` (low level), `flush()`, `shutdown()`
  - Parent/child linking via `AsyncLocalStorage`: no IDs passed around; concurrent traces stay separate
  - Background batching: every 1 s or 100 events, timer `unref`'d, flush on `beforeExit`
  - Never throws into user code: failed delivery retried once then dropped (counted in `scope.dropped`), queue capped at 10k events, one console warning per problem type
  - User errors are recorded on the span and rethrown unchanged
  - Payloads snapshotted as JSON-safe copies (circular refs, BigInt, Map/Set, Errors)
  - Turns itself off when there's no API key
- [x] `wrapAnthropic(client)`: traces `messages.create` and `beta.messages.create` as `llm` spans with the full request (needed for replay in week 4), response content, model and token usage. Returns the SDK's own promise, so `.withResponse()` keeps working. Streaming calls pass through untraced for now.
- [x] `examples/support-agent`: Claude Opus 5.5 support agent with 3 tools (order lookup, policy search as `retrieval`, refund). Manual tool loop on the Messages API so every model and tool call is its own span. Server-side refusal fallback on (`fallbacks: "default"`). Uses a scripted mock when `ANTHROPIC_API_KEY` isn't set. One sample question asks about a missing order to produce an error trace.
- [x] 11 SDK tests; every batch the SDK sends is validated against the server schema

## Day 5 — dashboard (`apps/web`)

- [x] Next.js 16 + Tailwind 4, Geist fonts, light/dark from the OS setting
- [x] `/traces`: newest first, status dot (child errors bubble up), input preview, spans, duration, tokens, cost, relative time; cursor pagination; refreshes every 5 s while visible; `j`/`k` + `Enter`
- [x] `/traces/[id]`: collapsible span tree, waterfall on one time axis, cost per LLM call; inspector with duration, model, tokens, cost, error; LLM input/output shown as a conversation (system, user, assistant, tool calls `→`, tool results `←`) with a Raw JSON toggle; `j`/`k`, `←`/`→`, `Esc`; selected span kept in the URL (`?span=`) so links are shareable
- [x] Payloads load only for the selected span (`/api/traces/:trace/spans/:span`) and are cached in the browser
- [x] New `SpanStore` reads: `listTraces` (one query: root-span index + per-trace totals), `getTraceSpans` (no payloads), `getSpan`
- [x] Fix: migrations moved to `packages/db/src/migrate.ts`, because Next.js tried to bundle the migrations folder
- [x] 60 tests passing; production build passes

## Measured (production build, local)

| Check                          | Result     | Budget     |
| ------------------------------ | ---------- | ---------- |
| `/traces` server response      | 29 ms      | < 200 ms ✓ |
| `/traces/[id]` server response | 24 ms      | < 200 ms ✓ |
| First-load JS (gzipped)        | 174–177 KB | < 150 KB ✗ |

The JS overshoot is mostly the Next.js + React runtime; our components are small. Week 2: run the bundle analyzer and either trim or set a realistic budget for the Next baseline.

## Known gaps (on purpose)

- No login yet: the dashboard shows the seeded `default` project.
- A trace with several root spans is listed once per root. The SDK always makes one root, so only hand-made data hits this.
- Cost needs model + usage in the same batch (always true with the SDK).

## How to see it

```bash
pnpm infra:up
pnpm dev         # terminal 1: ingest :4000 + dashboard :3000
pnpm example     # terminal 2
# open http://localhost:3000
```
