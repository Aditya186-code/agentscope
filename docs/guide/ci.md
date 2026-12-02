# CLI & CI: `agentscope eval run`

Run your agent over a dataset, score it, upload the experiment, compare with a baseline, and fail CI when it gets worse.

## Entry file

```ts
// evals/agent.eval.ts
import type { ScorerConfig } from "@agentscope/schema";
import { myAgent } from "../src/agent";

export const scorers: ScorerConfig[] = [
  { type: "contains", ignoreCase: true },
  { type: "llm_judge", rubric: "Accurate, polite, at most two sentences." },
];

export default async function task(input: unknown, { expected }: { expected: unknown }) {
  return myAgent(input); // return the output to score
}
```

- No `scorers` export and the dataset has expected answers → `exact` is used.
- `llm_judge` uses Claude via `ANTHROPIC_API_KEY` (or export your own `judge`). Without one, judge scorers are skipped (with a warning), not scored 0.
- Each item runs inside a trace named `eval: <name>`; spans your agent records with the AgentScope SDK nest under it (all SDK instances in a process share the trace context), and each result links to its trace.
- Optional `export const concurrency = 3`.

## Run it

```bash
pnpm agentscope eval run --dataset refunds --entry examples/support-agent/evals/agent.eval.ts \
  --baseline main --fail-on "score<-0.05,cost>+20%,errors>0" --summary eval.md
# shortcut for the example agent:
pnpm example:eval --dataset refunds --name "prompt v1"
SUPPORT_SYSTEM_PROMPT="You are an empathetic…" pnpm example:eval --dataset refunds --name "prompt v2"
```

| flag                   | meaning                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `--dataset`, `--entry` | required                                                                                    |
| `--name`               | default `<branch>@<sha7>`                                                                   |
| `--concurrency`        | default 5                                                                                   |
| `--baseline [branch]`  | compare with the newest experiment on that branch (`--baseline ""` = newest on the dataset) |
| `--fail-on`            | rules, below; exit code 1 when one breaks                                                   |
| `--summary file.md`    | PR-comment markdown · `--json file` full results · `--no-upload`                            |

Env: `AGENTSCOPE_API_KEY` (required), `AGENTSCOPE_ENDPOINT` (default `http://localhost:4000`), `AGENTSCOPE_APP_URL` (links), `ANTHROPIC_API_KEY`. In GitHub Actions the branch comes from `GITHUB_HEAD_REF` and the sha from `GITHUB_SHA`.

Exit codes: `0` passed · `1` a `--fail-on` rule broke · `2` usage or runtime error.

### `--fail-on` rules

Comma-separated `<metric><op><value>`; metric is `score` (overall), `score:<scorer name>`, `cost`, `latency` (p50), `errors` or `regressions` (items whose score dropped).

| value    | meaning                     | example                                    |
| -------- | --------------------------- | ------------------------------------------ |
| unsigned | absolute value of this run  | `score<0.8`, `errors>0`, `regressions>0`   |
| signed   | change vs baseline          | `score<-0.05` (dropped more than 5 points) |
| `%`      | relative change vs baseline | `cost>+20%`, `latency>+50%`                |

Baseline rules are skipped (and say so) when there's no baseline yet. Only scorers both runs have are compared.

## GitHub Action

`.github/actions/eval` runs the CLI, writes the summary to the job summary, posts **one** PR comment (updated on every push, found by a hidden marker), and fails the job on regressions. On the baseline branch itself it just records a new baseline.

```yaml
permissions: { contents: read, pull-requests: write }
steps:
  - uses: actions/checkout@v4
  # … install your deps …
  - uses: ./.github/actions/eval # copy it into your repo, or reference this repo's path
    with:
      dataset: refunds
      entry: evals/agent.eval.ts
      baseline: main
      fail-on: "score<-0.05,errors>0"
      api-key: ${{ secrets.AGENTSCOPE_API_KEY }}
      endpoint: ${{ secrets.AGENTSCOPE_ENDPOINT }}
      app-url: ${{ secrets.AGENTSCOPE_APP_URL }}
      anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

`.github/workflows/eval.yml` is a working example for this repo's support agent; it skips itself until the `AGENTSCOPE_API_KEY` / `AGENTSCOPE_ENDPOINT` secrets point at a deployed AgentScope. `.github/workflows/ci.yml` runs lint, typecheck and all tests (with Postgres, Redis and ClickHouse as services) on every push and PR.
