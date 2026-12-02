# Week 2 · Day 4 — `⌘K` palette + JS budget

**Goal:** every action is a keystroke away, and every page ships under 150 KB of JS.

## Done

- [x] `⌘K` / `Ctrl+K` command palette, also opened from the "Search or jump to…" button in the header
  - **Go to:** Traces, Settings, Create an API key
  - **Filters:** Show errors, Errors in the last hour, Last 24 hours, Expensive (≥ $0.05), Slow (≥ 10 s), Clear filters
  - **Projects:** "Switch to …" for each of your other projects
  - **Account:** Sign out
  - Any text also offers **Search traces for "…"** (last option, so commands win on Enter)
  - Keys: `↑`/`↓` (or `Ctrl+N`/`Ctrl+P`), `Enter`, `Esc`; mouse works too
  - Matching: every word must match the title or hidden keywords ("cost", "failed", "logout"); title-prefix matches rank first
- [x] The palette's code (2 KB gz) loads only the first time you open it, so it adds nothing to page load
- [x] Replaced the Better Auth browser client (`better-auth/react`, ~11 KB gz) with a 25-line `fetch` wrapper in `lib/auth-client.ts` for sign-in, sign-up and sign-out. The server side is unchanged.
- [x] 5 ranking tests (`app/(app)/palette/commands.test.ts`); 84 tests passing

## JS budget — measured (production build, gzipped, modern browser)

| Page        | Before | After      | Budget     |
| ----------- | ------ | ---------- | ---------- |
| `/login`    | 145 KB | **133 KB** | < 150 KB ✓ |
| `/traces`   | 151 KB | **141 KB** | < 150 KB ✓ |
| `/settings` | 151 KB | **141 KB** | < 150 KB ✓ |

Earlier logs reported 174–189 KB. That number wrongly included a 38 KB polyfill file that Next.js marks `noModule`, so modern browsers never download it. The table uses the corrected count.

Where the 141 KB goes: React DOM ~70 KB, Next.js router/runtime ~55 KB, our code ~15 KB. There's little left to trim without leaving Next.js, so new features must stay lazy (`next/dynamic`) or server-rendered. Server response stayed at 17–23 ms.

## Verified in a real browser (scripted, throwaway accounts, deleted afterwards)

- Sign-up and sign-in through the new fetch client; a wrong password shows "Invalid email or password"
- `Ctrl+K` opens the palette, fetching exactly one extra file
- "errors" → ↓ → Enter goes to `/traces?status=error`; "refund" + Enter → `/traces?q=refund`; Esc closes
- Header button + "settings" + Enter → `/settings`
- "switch" + Enter moves to the other project (header updates)
- "sign out" signs out; `/traces` then redirects to `/login`

## Next (Day 5)

SDK redaction hook + sampling, Playwright suite for login → key → ingest → trace, week 2 demo. GitHub sign-in needs an OAuth app (client ID + secret).
