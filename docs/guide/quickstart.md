# Quickstart

Get your first agent trace in about five minutes. Want a guided tour with a ready-made agent first? Try the [Tutorial](tutorial.md).

## 1. Get an API key

Sign in to the dashboard. A new project shows **Send your first trace**: click **Create key**. The key is shown once and is filled into the code on that page. You can also create keys under **Settings → API keys**.

Running AgentScope yourself? `pnpm install && cp .env.example .env && pnpm run bootstrap && pnpm dev`, then open http://localhost:3000. See [Deploy](deploy.md) for production.

## 2. Add the SDK

Set two environment variables for your agent:

```bash
AGENTSCOPE_API_KEY=as_live_...
AGENTSCOPE_ENDPOINT=https://your-ingest-host   # http://localhost:4000 locally
```

**TypeScript**

```ts
import Anthropic from "@anthropic-ai/sdk";
import { AgentScope, wrapAnthropic } from "@agentscope/sdk";

const scope = new AgentScope(); // reads the env vars
const claude = wrapAnthropic(new Anthropic(), scope); // every call → an LLM span

const answer = await scope.trace("support-agent", { input: { question } }, async () => {
  const order = await scope.span("lookup_order", { type: "tool", input: { id } }, () =>
    lookupOrder(id),
  );
  const res = await claude.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 1024,
    messages,
  });
  return res.content;
});
await scope.flush(); // serverless: before returning
```

**Python**

```python
from anthropic import Anthropic
from agentscope import AgentScope, wrap_anthropic

scope = AgentScope()
claude = wrap_anthropic(Anthropic(), scope)

@scope.span(type="tool")
def lookup_order(order_id): ...

@scope.trace(name="support-agent")
def agent(question):
    order = lookup_order("4471")
    return claude.messages.create(model="claude-opus-5-5", max_tokens=1024,
                                  messages=[{"role": "user", "content": question}])
```

**Already using OpenTelemetry?** Point your OTLP/HTTP exporter at `<ingest>/v1/traces` with the header `Authorization: Bearer <key>`. GenAI attributes become LLM and tool spans ([details](ingest-api.md)).

**MCP tools:** wrap the client (`wrapMcpClient(client)` in TS, `wrap_mcp_session(session)` in Python) and each tool call becomes a span.

## 3. Run your agent

Traces appear within a few seconds. Click a trace to see its tree and timeline, then click any step for its input, output, tokens, cost and error.

## Next

- **Replay** a failing LLM step with a different prompt or model (needs a provider key in Settings).
- Save interesting runs to a **dataset** with **+ Dataset**, then run [evals](evals.md) and gate pull requests in [CI](ci.md).
- Set up **alerts** in Settings for error rate, cost, latency or eval score drops.
- Full references: [TypeScript SDK](sdk.md), [Python SDK](../../sdk-python/README.md), [Ingest API](ingest-api.md), [Dashboard](dashboard.md).
