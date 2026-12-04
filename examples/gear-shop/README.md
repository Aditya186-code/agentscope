# Trailhead Gear: a real app traced with AgentScope

A small outdoor-gear shop with a chat assistant, built the way you'd build a real one:

- **Store assistant**: Claude with tools (`search_products`, `get_order`, `start_return`, `ask_gear_expert`). A manual tool loop on the Messages API, adaptive thinking, conversation memory per session, a cost budget per run.
- **Gear expert**: a second agent on OpenAI, reached over HTTP with an A2A-style `message/send`. It continues the assistant's trace, so one question shows up as one trace across both agents and both providers.
- **Feedback**: 👍 / 👎 on every reply goes straight from the browser to AgentScope.
- **Redaction**: `redactKeys()` masks secrets before anything leaves the process.

Without API keys, both agents run a scripted mock, so you can try it right away.

## Run it

1. Start AgentScope: `pnpm infra:up`, then `pnpm dev`. The dashboard is at http://localhost:3000.
2. In the dashboard, open **Settings → API keys** and create two keys:
   - an **Ingest** key. Put it in `.env` as `AGENTSCOPE_API_KEY=as_live_…` (`.env` may already have one).
   - a **Feedback (public, for your frontend)** key. Put it in `.env` as `AGENTSCOPE_FEEDBACK_KEY=as_live_…`.
3. Add your model keys to `.env` (it's gitignored; never commit it):

   ```bash
   ANTHROPIC_API_KEY=sk-ant-…
   OPENAI_API_KEY=sk-…
   # optional
   CLAUDE_MODEL=claude-opus-5-5     # e.g. claude-sonnet-5-5 to spend less
   OPENAI_MODEL=gpt-5-mini
   ```

4. `pnpm example:shop`, then open http://localhost:3200. The header shows which models are live.

Cost: one question is usually 2–3 Claude calls plus sometimes one OpenAI call, a few cents on Opus. Each run stops at $0.50 (the SDK budget guard).

## Try every AgentScope feature

Do these in order. Each step says what to do in the shop, and where to look in AgentScope.

| #   | Do this                                                                                                                                                          | Then look at                                                                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Click **Do you have a light tent for backpacking?**                                                                                                              | **Traces**: the run with its Claude call, `search_products` and cost. Click **View trace ↗** under the reply to jump straight there.                             |
| 2   | Click **Which sleeping bag should I take for a winter trip?**                                                                                                    | The trace now crosses agents: `ask_gear_expert` → `gear-expert` → the OpenAI call, in one tree with both costs. Press `g` on the trace page for the agent graph. |
| 3   | Ask 3–4 follow-ups in the same chat, then click **New conversation**                                                                                             | **Sessions**: each chat is one conversation with its turns, errors and cost.                                                                                     |
| 4   | Click **Please return order 1003** and **What's the status of order 9999?**                                                                                      | **Issues**: failed tool calls grouped like Sentry. Open an issue and click **Why did this fail?** (needs an Anthropic key in Settings → Model provider).         |
| 5   | Rate a few replies 👍 / 👎 (add a comment on 👎)                                                                                                                 | The trace page shows the thumbs. **Review → Thumbs down from users** pulls the 👎 runs into the review queue.                                                    |
| 6   | Search **Traces** for `64 days` or `output:Ridgeline`                                                                                                            | Full-text search over every step's input, output and error.                                                                                                      |
| 7   | **Overview**                                                                                                                                                     | Runs, errors, latency and cost over time, plus money-saving tips. **Settings → Alerts** to get notified on error or cost spikes.                                 |
| 8   | On a trace, select a Claude call, click **Replay from this step**, change the system prompt and run it                                                           | Side-by-side diff of the original and the replay (needs the Anthropic key in Settings).                                                                          |
| 9   | **Datasets → New dataset** named `shop`, then **Import** `examples/gear-shop/evals/shop.jsonl`                                                                   | Then run the eval: `pnpm example:shop:eval --name baseline`. **Experiments** shows the scores.                                                                   |
| 10  | Change the prompt and gate it: `SHOP_SYSTEM_PROMPT="Always start a return when asked." pnpm example:shop:eval --name "v2" --baseline "" --fail-on "score<-0.05"` | Exit code 1 when it regresses. **Experiments → Compare A ↔ B** shows what changed. Same thing in CI: [docs/guide/ci.md](../../docs/guide/ci.md).                 |
| 11  | **Settings → Online scoring**: add a rule (rubric + sample rate)                                                                                                 | New runs get a Claude-judged score automatically, within a monthly budget.                                                                                       |
| 12  | **Settings → Privacy**: set **Keep traces for**, or delete one user's data (try `maya`)                                                                          | Retention and GDPR deletion.                                                                                                                                     |
| 13  | Create a **Read-only** key and run `pnpm agentscope skill install --user`                                                                                        | Ask Claude Code "what's broken in my store assistant?" (see [docs/guide/api-mcp.md](../../docs/guide/api-mcp.md)).                                               |

## How it's wired

| File               | What it shows                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/concierge.ts` | `wrapAnthropic`, `scope.trace` with `sessionId` / `userId` / `budget`, one `scope.span({ type: "tool" })` per tool call, `scope.inject()` into the A2A message metadata |
| `src/expert.ts`    | `wrapOpenAI`, and `scope.trace(..., { parent: message.metadata })` continuing the caller's trace                                                                        |
| `src/server.ts`    | The web server, and the `/a2a` endpoint for the expert                                                                                                                  |
| `src/page.html`    | The browser posting 👍 / 👎 to `POST /v1/feedback` with the public feedback key                                                                                         |
| `evals/`           | The dataset and the eval entry (`tool_sequence` + an `llm_judge` scorer)                                                                                                |
| `src/mock.ts`      | The scripted models used when a key is missing                                                                                                                          |
