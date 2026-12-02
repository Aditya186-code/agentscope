# Reddit draft

**Title:** I built a "Sentry for AI agents": traces every LLM/tool call, lets you replay a failed step with a different prompt

**Body:**

Debugging multi-step agents was painful for me: a run fails on step 14 and the logs are a wall of JSON. So I built AgentScope:

- SDKs for TypeScript and Python (plus an OpenTelemetry endpoint that understands the GenAI semantic conventions, so OpenLLMetry/OpenInference apps work as-is)
- Each run shows as a tree + timeline with tokens and cost per step
- Replay from any LLM step with an edited prompt/model; tool results are reused from the original run
- Datasets + evals + a CLI that fails CI when quality drops
- MCP tool calls are traced too
- Alerts to Slack/webhooks

Self-hostable with Docker Compose. Happy to answer questions about the design (ClickHouse for spans, BullMQ micro-batching, why the SDK never blocks).

<link>
