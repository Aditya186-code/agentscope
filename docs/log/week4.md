# Week 4 — Replay & diff

**Goal:** take a bad trace, fix the prompt in the UI, replay, see the difference.

## Done

- [x] **Full LLM request on llm spans:** already recorded by `wrapAnthropic` since week 1; replay reads it.
- [x] **Provider keys** (`packages/db/src/provider-keys.ts`, table `provider_keys`): one Anthropic key per project, AES-256-GCM (`v1.iv.tag.ct`), key from `AGENTSCOPE_ENCRYPTION_KEY` or HKDF of `BETTER_AUTH_SECRET`. Write-only UI in Settings → Model provider (`•••• last4`). Optional base URL: https only, `http://localhost` allowed outside production.
- [x] **Replay engine** (`packages/replay`, pure, 9 tests): recorded tool results keyed by tool name + stable-stringified args; `applyEdits` (system / model / max tokens); `runReplay` loops up to 10 turns → `completed` / `diverged` (tool call never made in the original) / `max_turns` / `error`. Refuses truncated requests.
- [x] **Replay worker** (`apps/worker/src/replay.ts`, queue `replay`): 1 attempt, concurrency 4, streams via `messages.stream().finalMessage()`. Writes each step as it happens into a new trace (tag `replay`, `replayOf`/`replayFrom`); the root always closes, even on a crash.
- [x] **UI:** "↻ Replay from here" on finished LLM spans opens a lazy-loaded dialog (prefilled system prompt / model / max tokens, `⌘↵`). Only changed fields are sent. Then `/compare?a=&b=`: two columns from the replayed step, per-step text/tool calls, tokens/cost/duration with deltas, status + reason, auto-refresh until done. Replay traces link back via "Compare with original →".
- [x] **Tests:** replay 9, worker +3, db provider keys, web `compare.test.ts` (3). New e2e `replay.spec.ts` runs the whole flow against a fake streaming Anthropic server (base URL = localhost) — no real key needed.
- [x] Totals: 145 unit tests + 7 e2e, all green.

## Side work

- Competitive research (`docs/research/`): replay alone isn't unique (Laminar, Kitaru); lead with no-code replay + diff + issues. Top post-week-8 items added to ROADMAP "Later".
- Token-efficient context layer for Claude sessions: `docs/context/` (INDEX, decisions, PLAN summary, token tips) + a CLAUDE.md pointer.

## Notes / next

- Replay only supports Anthropic. Streaming user calls aren't traced by `wrapAnthropic`, so they can't be replayed yet.
- Week 5: datasets, scorers, experiments (compare view can reuse `lib/compare.ts`).
