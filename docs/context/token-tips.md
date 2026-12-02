# Token tips for this repo

## Orient cheaply

1. `docs/context/INDEX.md` → find the file; `docs/context/decisions.md` → why it is that way. Open source only after that.
2. Read ranges, not files: `git grep -n 'listTraces' -- packages/db` then `sed -n 200,260p <file>` (or Read with offset/limit).
3. Signatures only: `git grep -nE '^export' -- <path>`. Biggest files: `trace-view.tsx` (~570 lines), `clickhouse/store.ts` (~430), `sdk-ts/src/client.ts` (~360), `span-store.ts` (~340).
4. Need the plan? `docs/context/PLAN-summary.md`; open `docs/PLAN.md` only for §6/§7 detail (`sed -n '/^## 6/,/^## 7/p' docs/PLAN.md`).
5. Logs: read only the latest `docs/log/*.md`, and only its "Done"/"Known gaps".

## Never read

`pnpm-lock.yaml`, `packages/db/drizzle/meta/*` (snapshots), `node_modules/`, `apps/web/.next/`, `docs/product/agentscope.html`. Plain `grep -r` wanders into `.next` source maps (200 KB+ of output): use `git grep` (`--untracked` for new files) or `rg`.

## Compact command output

- `pnpm check 2>&1 | tail -30`; on failure `pnpm check 2>&1 | grep -nE 'error|✖|FAIL' | head -40`.
- One package: `pnpm --filter @agentscope/db test 2>&1 | tail -20`; one file: `pnpm --filter @agentscope/db exec vitest run src/merge.test.ts`.
- `pnpm typecheck 2>&1 | grep -E 'error TS' | head`; `pnpm lint 2>&1 | tail -20` (then `pnpm format`).
- `pnpm e2e 2>&1 | tail -25`; benches: `pnpm bench:read 2>&1 | tail -15`.
- `git status --short`, `git diff --stat`, `git diff -- <one file>`; never dump a whole diff with the lockfile in it (`git diff -- . ':!pnpm-lock.yaml'`).
- `next build` output: grep the route table only (`| grep -E '^[├└┌]'`).

## Delegate

- Use a subagent (Explore) for broad "where is / how does X work across the repo" sweeps; keep only its conclusion.
- Do it yourself when you already know the file (INDEX.md usually tells you).
- Parallel independent work (e.g. store query + UI) can go to forks; don't run the same search twice.

## Keep the map fresh (end of every feature)

- New/moved/removed module or key export → one line in `INDEX.md` (keep it ≤ ~80 lines; merge lines rather than grow).
- New non-obvious decision or gotcha → one bullet in `decisions.md`; delete bullets that stop being true; drop "WIP" once merged.
- Weekly log (`docs/log/weekN.md`): Done / Measured / Known gaps, terse; no code dumps, no repeating INDEX/decisions.
