# X thread draft

1/ Your AI agent failed in production. Which of its 23 steps went wrong?

I built AgentScope to answer that in one click. 🧵

2/ Add 3 lines (TS, Python, or point your OpenTelemetry exporter at it). Every LLM call and tool call shows up as a tree with inputs, outputs, tokens and $ cost.
[screenshot: trace tree + waterfall with the red failing step]

3/ Found the bad step? Edit the prompt right there and replay from that point. Tool calls reuse the recorded results, so nothing real gets re-run. Compare side by side.
[GIF: replay dialog → compare page]

4/ Then lock the fix in: save the run to a dataset, and `agentscope eval run` fails the PR if the score drops or cost jumps.
[screenshot: PR comment with the eval table]

5/ Plus alerts on error rate, cost, p95 and eval score drops → Slack.

Fast by design: ingest p99 < 20 ms, < 150 KB JS per page, queries < 200 ms on 1M spans.

6/ Self-hostable. Try it: <landing URL> · docs: <docs URL>
