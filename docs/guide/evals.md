# Evals: datasets, scorers, experiments

The loop: a trace goes wrong → save it as a test case → change the prompt/model → run the agent over the dataset → compare the two runs item by item.

## 1. Build a dataset

- From a trace: open it, select a span, press **+ Dataset**. Input = the span's input; expected = its output (edit it to the answer you wanted).
- By hand: **Datasets → (dataset) → + Add item**.
- From a file: **Import JSONL**, one object per line: `{"input": …, "expected": …, "metadata": {…}}` (`input` required). **Export** gives the same format.

## 2. Run an experiment

Experiments run where your agent runs (your machine or CI) and upload the results. Use the CLI with an entry file that exports your task (full reference: [ci.md](ci.md)):

```bash
pnpm example:eval --dataset refunds --name "prompt v1"
SUPPORT_SYSTEM_PROMPT="You are an empathetic support agent…" pnpm example:eval --dataset refunds --name "prompt v2"
```

It fetches `GET /v1/datasets/refunds`, runs the agent on each item (5 at a time, each run traced), scores the outputs and uploads them to `POST /v1/experiments` (see [ingest-api.md](ingest-api.md)). For a custom runner, `runExperiment` from `@agentscope/evals` does the same in code.

## 3. Scorers

Every scorer returns 0–1 (plus a reason when it fails). A scorer that throws scores 0; it never fails the run. Items whose task threw get 0 on every scorer.

| type          | config                                         | passes when                                                                                                                                              |
| ------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exact`       | —                                              | output equals expected (strings trimmed; objects compared regardless of key order)                                                                       |
| `contains`    | `value?`, `ignoreCase?`                        | output text contains `value` (default: expected)                                                                                                         |
| `regex`       | `pattern`, `flags?` (`imsu`)                   | output text matches                                                                                                                                      |
| `json_schema` | `schema`                                       | output (parsed if it's a JSON string) matches: type, properties, required, additionalProperties, items, enum, const, min/max length/items/value, pattern |
| `numeric`     | `min?`, `max?`                                 | output is a number in range                                                                                                                              |
| `llm_judge`   | `rubric`, `model?` (default `claude-opus-5-5`) | Claude grades 1–5 against the rubric → (n − 1) / 4, with its reasoning                                                                                   |

Give a scorer a `name` to show something friendlier than its type. `llm_judge` needs a judge function (the example uses your `ANTHROPIC_API_KEY`).

### Tool scorers

These check what the agent _did_: the tool spans it ran during the item (spans with `type: "tool"`, from any `AgentScope` instance in the process, including inside the agent's own `trace()`). `agentscope eval run` records them in memory; nothing extra is sent.

| type            | config                                        | score                                                                                                          |
| --------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `tool_called`   | `tool`, `args?`, `never?`                     | 1 if `tool` was called with `args` contained in its input (objects match by key). With `never`: 1 if it wasn't |
| `tool_sequence` | `tools?` (default `expected.tools`), `exact?` | 1 if the tools were called in this order (others may come between, unless `exact`); else the share matched     |
| `tool_success`  | —                                             | share of tool calls that didn't throw (1 when none were made)                                                  |

```ts
export const scorers: ScorerConfig[] = [
  { type: "tool_called", name: "looks up the order", tool: "lookup_order" },
  { type: "tool_called", tool: "issue_refund", args: { order_id: "4471" }, never: true },
  { type: "tool_sequence" }, // dataset items like {"input": …, "expected": {"tools": ["lookup_order", "issue_refund"]}}
];
```

The reason says what happened instead, e.g. `issue_refund was never called (called: lookup_order → search_refund_policy)`. With `runExperiment`, set `meta.toolCalls` in your task (pass the same array as `toolCalls` to `scope.trace`).

## 4. Compare

**Experiments**, tick two, **Compare A ↔ B**. You get per-scorer means with deltas and every item side by side, regressions first. Results are matched by dataset item id (or identical input), so compare runs of the same dataset.
