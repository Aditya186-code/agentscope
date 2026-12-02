# Show HN draft

**Title:** Show HN: AgentScope – see every step your AI agent takes, replay the broken one

**URL:** <landing page URL>

**First comment (post right after submitting):**

Hi HN, I built AgentScope because debugging agents felt like debugging without stack traces. An agent makes 5–30 LLM and tool calls per run; when it fails or costs 10× what it should, the logs don't tell you which step went wrong or why.

What it does:

- **Traces:** a small SDK (TypeScript, Python, or any OpenTelemetry exporter) records each LLM call and tool call with inputs, outputs, tokens and cost. The dashboard shows the run as a tree and a waterfall.
- **Replay:** on any LLM step, edit the prompt or model and re-run from that point. Tool calls reuse the results recorded in the original run, so you can test a fix without side effects. Original and replay open side by side.
- **Evals in CI:** save real runs to a dataset in one click, then `agentscope eval run` scores your agent on it and fails the PR on rules like `score<-0.05` or `cost>+20%` (one PR comment, updated in place).
- **Alerts:** error rate, cost, p95 and eval score drops to Slack or a webhook.

Some engineering notes: ingest validates and enqueues in under 20 ms p99 and returns 202; a worker micro-batches into ClickHouse; dashboard queries stay under 200 ms on 1M spans; every page ships < 150 KB of JS. The SDK never throws into your code and never blocks it.

It's self-hostable (Docker Compose or Fly configs in the repo). I'd love feedback on the replay model in particular. Is reusing recorded tool results the right default, or do you want live tool calls?
