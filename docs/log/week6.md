# Week 6 — CLI & CI

**Demo:** a change that makes the agent worse → the eval fails with a clear summary.

## Done

- [x] **`packages/cli`** — `agentscope eval run --dataset --entry [--baseline] [--fail-on] [--summary] [--json] [--no-upload]`. Loads `.ts` entries via tsx, validates scorers and rules before running, traces each item, uploads with retries (idempotent id), exit 0/1/2. Logic is `runEval(opts, deps)` with injected I/O (4 tests with a fake ingest).
- [x] **Baseline + `--fail-on`** (`packages/evals/src/ci.ts`, 5 tests): `score<-0.05`, `score:<name><0.8`, `cost>+20%`, `latency>+50%`, `errors>0`, `regressions>0`. New `GET /v1/experiments/latest`.
- [x] **PR summary markdown** with a hidden marker; **GitHub Action** `.github/actions/eval` (composite: run → job summary → create/update one PR comment → verdict) + example workflow `.github/workflows/eval.yml` (skips without secrets).
- [x] **Repo CI** `.github/workflows/ci.yml`: lint, typecheck, all tests with Postgres/Redis/ClickHouse services.
- [x] SDK: trace context shared by all AgentScope instances, so the user's spans nest under the eval trace (test added).
- [x] Fairer comparisons: only scorers both runs have count; judge scorers without a judge are skipped instead of scoring 0 (that showed up as a fake 4-item regression in the first live run).
- [x] Example agent's eval is now an entry file (`examples/support-agent/evals/agent.eval.ts`); `pnpm example:eval` runs the CLI on it.

## Live check

`pnpm example:eval --dataset refunds --baseline "" --fail-on "score<-0.05"` → 75% vs baseline 75%, 0 regressed, ✓ passed. With a judge-only baseline mismatch it now compares only shared scorers.
