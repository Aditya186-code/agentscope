# Week 1 · Day 3 — API keys + cost

**Goal:** only requests with a valid API key are accepted, and every LLM span gets a dollar cost.

## Done

- [x] API keys: `as_live_` + 43 random chars (32 bytes). Stored as SHA-256 only; prefix kept for display
- [x] `pnpm db:create-key [projectSlug] [name]` prints a key once
- [x] Ingest reads `Authorization: Bearer <key>` → project; missing/wrong/revoked → 401
- [x] `ApiKeyResolver`: in-memory cache (valid keys 60 s, unknown keys 5 s, max 10k entries), malformed keys rejected before hashing, `last_used_at` written at most once a minute per key, in the background
- [x] `packages/pricing`: price table for all current Claude models (as of 2026-11-03), provider id normalisation (Bedrock/Vertex/dated ids), cache read/write pricing, Haiku 5.5 long-context tier, unknown model → `null` (never guessed)
- [x] Cost computed on write when a span's batch has model + usage → `spans.cost_usd`
- [x] 47 tests passing (17 new)

## Verified by hand

| Check                                                 | Result                                                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| No key / random key                                   | 401 / 401                                                                                                    |
| Valid key                                             | 202                                                                                                          |
| Opus 5.5 span: 2,000 in + 300 out + 10,000 cache-read | `cost_usd = 0.016` ($0.008 + $0.006 + $0.002) ✓                                                              |
| `last_used_at` set                                    | ✓                                                                                                            |
| Latency with auth (100-span batches ×200)             | p50 22.0 ms · p95 31.1 ms · p99 38.8 ms (Day 2: 19.9 / 26.6 / 36.0 — auth adds ~no cost thanks to the cache) |

## Decisions

- **Cache instead of a DB lookup per request** — keeps auth off the hot path. Trade-off: a revoked key keeps working for up to 60 s.
- **`promptTokens` = uncached input tokens** (Anthropic's `input_tokens`); cache reads/writes are separate fields and priced separately.
- **Cost needs model + usage in the same batch.** The SDK (Day 4) will always put `model` on the `span-end` event for LLM spans, so this always holds for SDK users.
- **Bug caught by tests:** the first `last_used_at` write was skipped when the clock started at 0. Fixed by treating "never touched" separately.

## Next: Day 4 — TypeScript SDK

`trace()`, `span()`, AsyncLocalStorage context, background batching (1 s / 100 events), `flush()`, never throws into user code.

> Next session prompt: "Read ROADMAP.md and docs/log/week1-day3.md. Do Day 4."
