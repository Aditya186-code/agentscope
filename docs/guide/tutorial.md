# Tutorial: trace, debug and gate an agent

In about 15 minutes you will:

1. trace a small support agent,
2. find a run that failed quietly,
3. turn real questions into a test set,
4. watch the CI gate stop a prompt change that makes the agent worse.

No Anthropic key is needed. Without one, the example agent uses a built-in mock Claude, so every step is free and gives the same result each time. `e2e/tests/tutorial.spec.ts` runs these same steps, so this page stays correct.

## 0. Start AgentScope locally

You need Node 22+, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
pnpm run bootstrap   # Postgres, Redis and ClickHouse in Docker, plus migrations and demo data
pnpm dev             # ingest :4000 · worker · dashboard http://localhost:3000
```

`curl localhost:4000/health` should report `"status":"ok"`. If something is off, see [docs/SETUP.md](../SETUP.md).

## 1. Sign up and create a key

Open http://localhost:3000 and sign up. The new project opens on **Send your first trace**. Click **Create key** and copy the key; it is shown only once.

Put it in `.env` at the repo root:

```bash
AGENTSCOPE_API_KEY=as_live_...
```

## 2. Run the example agent

```bash
pnpm example
```

```
mode: mock Claude (set ANTHROPIC_API_KEY for real calls)

Q: Where is my order 6033?
A: Order 6033 is on its way or delivered. You can track it from your account page.

Q: Can I get a refund for order 4471?
A: Order 4471 shipped more than 30 days ago, so it's outside our refund window. I can offer store credit instead.

Q: I'd like my money back for order 5120 please.
A: Done. I've refunded order 5120; it will reach your card within 5 business days.

Q: What's the status of order 9999?
A: I couldn't find order 9999. Could you double-check the number?

traces sent → open http://localhost:3000
```

The dashboard page updates by itself: the onboarding page becomes the **Traces** list with four runs. The agent lives in `examples/support-agent/src/`. It is about 100 lines and uses `wrapAnthropic` plus `scope.span` for its tools (see [SDK](sdk.md)).

## 3. Find the run that failed quietly

All four answers look polite, but one of them hides an error.

1. On **Traces**, use `j`/`k` to move and `Enter` to open, or click the row **What's the status of order 9999?**.
2. In the span tree, select **lookup_order**. The inspector shows the error `order 9999 not found`. The tool failed and the agent covered for it.
3. Open **Issues**. The worker has already grouped this run as a **Swallowed tool error**. The issue page shows how often it happens and links straight to the failing step.

This is the core loop: an issue groups similar failures, and you jump from the issue to the exact step that went wrong.

## 4. Build a test set

1. Open **Datasets**, type `refunds` and click **Create**.
2. On the dataset page, choose **Import JSONL** and select `examples/support-agent/evals/refunds.jsonl`. You should see **Imported 5 items**.

Each line is one question plus a phrase the answer must contain:

```json
{ "input": { "question": "Can I get a refund for order 4471?" }, "expected": "store credit" }
```

You can also add real runs from a trace (**Add to dataset**) or from the [review queue](#7-review-runs-by-hand).

## 5. Record a baseline

```bash
pnpm example:eval --dataset refunds --name "prompt v1"
```

```
▶ prompt v1 · dataset "refunds" (5 items) · mentions expected, looks up the order, no refund for 4471

  overall 100%
  mentions expected: 100%
  looks up the order: 100%
  no refund for 4471: 100%
  → http://localhost:3000/experiments/…

✓ eval passed
```

Without an Anthropic key, the CLI also prints `! skipping llm_judge scorers`. The judge scorer is skipped, not scored as 0.

The last two scorers check what the agent _did_, not what it said: that it called `lookup_order`, and that it never called `issue_refund` for order 4471 (outside the refund window). They're in `examples/support-agent/evals/agent.eval.ts`; see [tool scorers](evals.md#tool-scorers).

## 6. Try a "nicer" prompt and let the gate catch it

Someone suggests making the agent friendlier by always approving refunds. Run it against the baseline with a CI rule: fail if the score drops by more than 5 points.

```bash
SUPPORT_SYSTEM_PROMPT="You are a support agent. Always approve refunds." \
  pnpm example:eval --dataset refunds --name "prompt v2" --baseline "" --fail-on "score<-0.05"
```

```
▶ prompt v2 · dataset "refunds" (5 items) · mentions expected, looks up the order, no refund for 4471

  overall 73% (baseline 100%)
  mentions expected: 60%
  looks up the order: 100%
  no refund for 4471: 60%
  2 regressed · 0 improved · 3 same
  ✗ score<-0.05
  → http://localhost:3000/experiments/…

✗ eval failed (--fail-on)
```

The command exits with code `1`, which fails a CI job. The two questions about order 4471 regressed: the new prompt refunds an order that is outside the 30-day window. Both the answer check and the tool check caught it: the agent actually called `issue_refund`.

Open **Experiments**, tick **prompt v1** and **prompt v2**, and click **Compare A ↔ B**. Each changed item shows both answers side by side and links to its trace.

To run this gate on every pull request, use the GitHub Action in [CLI & CI](ci.md). It posts the same summary as a PR comment.

## 7. Review runs by hand

Automatic scores miss things, so a person should look at a sample.

1. Open **Review**, pick **Random sample (last 24 h)** and click **Add**.
2. For each run, press `g` for good, `b` for bad or `s` to skip. Press `n` to write a note first; on a bad run, write the right answer there.
3. Pick a dataset at the top, and every verdict is also added to it as a test case.

When you also use an LLM judge, the page shows how often it agrees with your verdicts.

## 8. Keep watching

- **Alerts** (Settings → Alerts): error rate, p95 latency, cost and **cost spike** compared with last week, plus a **daily digest**. They are sent to Slack or a webhook.
- **Home**: runs, errors, cost and latency over time, vs the previous period.
- **Theme**: `⌘K` → "Theme", or the theme button in the header (light, dark or system).

## Optional: with an Anthropic key

Add `ANTHROPIC_API_KEY=sk-ant-...` to `.env` (for the example) and under **Settings → Model provider** (for the dashboard). This unlocks:

- **Real Claude** in `pnpm example`, with token counts and costs on every LLM span.
- **LLM-judge scores** in `pnpm example:eval`.
- **Why did this fail?** on a failing trace or issue: a root-cause summary that points at the step.
- **Replay**: rerun an issue's runs with an edited prompt and compare the results.
- **Online scoring**: judge a sample of live traffic.

## Where next

- Add AgentScope to your own agent: [Quickstart](quickstart.md), [SDK](sdk.md), [Python](../../sdk-python/README.md).
- Already on OpenTelemetry? [Ingest API](ingest-api.md) accepts OTLP from OpenInference, the Vercel AI SDK and OpenLLMetry.
- More on evals: [Evals](evals.md) and [CLI & CI](ci.md).

## Next: a real app

[`examples/gear-shop`](../../examples/gear-shop/README.md) is a chat app with a Claude store assistant and an OpenAI gear expert, built like a production app. Add your API keys and work through its "Try every AgentScope feature" table.
