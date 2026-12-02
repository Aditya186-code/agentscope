# Week 2 · Day 5 — SDK safety, browser tests, week 2 demo

**Goal:** safe to point at real traffic, and the critical flows can't silently break.

## Done

- [x] **Redaction:** `new AgentScope({ redact })` runs on every input/output before it leaves the process. `redactKeys(extraKeys, { patterns })` masks password/secret/token/api key/authorization/cookie/card fields anywhere in the tree (`access_token`, `x-api-key` masked; `max_tokens` not) plus regex matches in strings. If your redactor throws, the value becomes `"[redaction failed]"`: nothing unredacted leaks. The example agent uses it.
- [x] **Sampling:** `sampleRate: 0.1` keeps 10% of traces. Decided once per trace, so a trace is always complete or absent, never half.
- [x] **Error capture:** failed spans store `TypeError: message` plus the top 6 stack frames. The inspector shows the message with frames in a collapsible block.
- [x] **Instant key revocation:** revoking publishes on Redis; ingest drops its cached copy immediately (before: up to 60 s). Found by the new browser test.
- [x] **Whole trace row is clickable** (before: only the name). Found by the new browser test.
- [x] **GitHub sign-in:** wired up; appears on /login when `GITHUB_CLIENT_ID` + `GITHUB_CLIENT_SECRET` are set (SETUP.md has the steps). Not tested end-to-end: needs your OAuth app.
- [x] **Playwright suite** (`pnpm e2e`, 5 tests, ~15 s): signed-out redirect; sign up/out/wrong password/sign in; key → ingest → errors filter → open trace → failing step → revoke (→ 401 within 2 s); project isolation + palette switch; palette presets/search/Esc. Test users are deleted afterwards.
- [x] 90 unit tests + 5 browser tests passing

## Week 2 demo

`pnpm dev` → sign up at http://localhost:3000 → Settings → create key → put it in `.env` → `pnpm example` → Traces → open the red trace → click the failing step: the inspector shows the error, input and output.
