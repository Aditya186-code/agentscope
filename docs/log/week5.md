# Week 5 — Datasets, scorers, experiments

**Goal / demo:** failed traces → dataset → two experiments → see which prompt wins.

## Done

- [x] **Schemas** (`packages/schema/src/eval.ts`): `ScorerConfig` (6 types), `Score`, `ExperimentResult`, `ExperimentUpload` (client uuid, ≤ 5,000 results), `DatasetItemInput`.
- [x] **`packages/evals`** (pure, 9 tests): scorers incl. a small JSON Schema subset validator (no ajv) and an injected LLM judge (1–5 → 0–1, survives junk replies); `runExperiment` (bounded concurrency, per-item errors, `meta.traceId`); `summarize`; `compareExperiments` (match by item id or input, regressions first).
- [x] **Postgres tables** `datasets`, `dataset_items` (`seq` keeps import order), `experiments`, `experiment_results` + `packages/db/src/evals.ts`, all project-scoped (5 tests, incl. cross-project isolation and idempotent upload).
- [x] **API:** `GET /v1/datasets/:name`, `POST /v1/experiments` (validate → queue `experiments` → 202; worker summarises and saves in one transaction).
- [x] **UI:** "+ Dataset" in the span inspector (lazy dialog); `/datasets` + detail (add/edit/delete, JSONL import with per-line errors, export); `/experiments` (tick two → compare), detail, `/experiments/compare` (per-scorer Δ, filters, regressions tinted). Nav + ⌘K entries.
- [x] **Demo:** `pnpm example:eval` (agent extracted to `examples/support-agent/src/agent.ts`). On the mock: prompt v1 75% → empathetic v2 100% on the `refunds` dataset.
- [x] **Tests:** 163 unit + 8 e2e (new `evals.spec.ts`: trace → dataset → JSONL import/export → two uploads → compare).
- [x] **JS budget:** every page 133–142 KB gz. The experiments page first measured 171 KB because a client table imported a helper file that pulled in zod; client-safe helpers now live in `lib/eval-format.ts`.

## Decisions

- No `scorers` table: scorer configs travel with each experiment (what ran is what's shown). Saved, reusable scorers can come with the CLI config if needed.
- Experiments are small relational data → Postgres, not ClickHouse.
- Edit dialogs load the full item on demand; table rows only carry previews.

## Next (week 6)

`packages/cli` (`agentscope eval run`) built on `runExperiment`, `--baseline` + `--fail-on`, GitHub Action PR comment.
