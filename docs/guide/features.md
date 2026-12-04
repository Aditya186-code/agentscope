# Feature tour

Every AgentScope feature, a live example you can try in a few minutes, and how to get the most out of it. The examples use the **Trailhead Gear** demo shop (`pnpm example:shop`, http://localhost:3200): a Claude store assistant that asks an OpenAI "expert" agent for gear advice. Its walkthrough is in [examples/gear-shop/README.md](../../examples/gear-shop/README.md).

The loop AgentScope is built around: **see what happened → find what's broken → understand why → test a fix on real runs → stop it from coming back.**

## Setup (once)

1. `pnpm dev`, then sign up at http://localhost:3000.
2. **Settings → API keys → Create key** and put it in `.env` as `AGENTSCOPE_API_KEY`.
3. **Settings → Model provider**: paste your Anthropic key. It's used for "Why did this fail?", replays and online scoring, and stored encrypted.
4. `pnpm example:shop` and chat at http://localhost:3200.

## See what happened

### Tracing (SDKs, OpenTelemetry)

- **What it does:** records every agent run as a tree of steps: the agent, each LLM call (prompt, answer, tokens, cost) and each tool call (arguments, result, error).
- **Try it:** send the shop _"I need a tent for 2 people"_. **Traces** shows a `store-assistant` run within a second or two.
- **Best use:**
  - Wrap your client once (`wrapAnthropic`, `wrapOpenAI`) and every call is traced.
  - Pass `sessionId` and `userId` so chats and customers are searchable.
  - The SDK never throws into your code and never blocks it. Use `sampleRate` for high traffic.
  - Already on OpenTelemetry (Vercel AI SDK, OpenLLMetry, OpenInference)? Point the exporter at `/v1/traces` instead.
- **Docs:** [SDK](sdk.md) · [Python](../../sdk-python/README.md) · [OTel](ingest-api.md)

### Home

- **What it does:** shows runs, error rate, p50/p95 latency, cost and tokens over time. Every number links to the runs behind it.
- **Try it:** **Home → 24h**. Click the error rate to see the failed runs.
- **Best use:** check it daily. A jump in cost or p95 is usually a prompt or model change.

### Production / Evals / All

- **What it does:** hides eval runs (tag `eval`, set automatically by `agentscope eval run`) from Home, Traces and Sessions, so tests never inflate production numbers.
- **Try it:** run `pnpm example:shop:eval`, then flip the sidebar switch between **Production** and **Evals**.

### Traces list and search

- **What it does:** lists every run, with filters for status, agent, model, tag, user, session, prompt version, cost and duration. Full-text search covers every step's input, output and error.
- **Try it:** search `4471` to find the run where a customer asked about a missing order. Then try `status:error 4471`, or `output:"not found"` to search only outputs.
- **Best use:**
  - One query bar does it all: `status:error model:claude-opus-5-5 cost>0.05 user:maya`.
  - Save what you check often under **Views** (errors in the last hour is built in).
  - Each failed run shows how many steps failed; click a user or tag in a row to filter by it.
  - Keyboard: `/` to search, `j`/`k` to move, `Enter` to open.
  - **⌘K → "Errors in the last hour"** is the fastest triage.

### Trace view

- **What it does:**
  - Left: the step tree with a timeline.
  - Right: the selected step's input, output, error and stack trace.
  - The agent graph shows which agent called which.
- **Try it:** open the `4471` run and click **get_order**. You'll see the red error "order 4471 not found" and a **⚑ Swallowed tool error** tag: the tool failed but Claude answered as if it hadn't.
- **Best use:** keys `j`/`k` (steps), `h`/`l` (collapse/expand), `w` (explain), `g` (agent graph).

### Agents calling agents

- **What it does:** when one agent calls another (A2A or HTTP), both appear as one trace via W3C `traceparent`.
- **Try it:** ask the shop _"Which sleeping bag for a winter trip?"_. The Claude assistant calls the OpenAI expert, and the expert's steps sit inside the same trace.
- **Best use:** `scope.inject(headers)` on the caller and `trace(name, fn, { parent })` on the callee. [SDK → Agents calling agents](sdk.md)

## Find what's broken

### Issues

- **What it does:** every run is scanned about 30 s after it finishes, and failures are grouped the way Sentry groups crashes: one issue with a count and the runs behind it. Kinds:
  - **Error**
  - **Swallowed tool error**
  - **Tool loop:** same tool, same arguments, again and again
  - **Runaway run**
  - **Truncated response:** hit max tokens
  - **Unknown tool:** the model called a tool that doesn't exist
  - **Stuck run:** never finished
  - **Expensive run**
- **Try it:** after the `4471` chat, **Issues** shows _Swallowed tool error_. Open it, then **Resolve** it once fixed. It reopens if the problem comes back.
- **Best use:** the red count in the sidebar is your to-do list. Fix the most frequent issue first.

### Sessions

- **What it does:** shows multi-turn chats as one conversation. Turns where the user pushes back ("No, that's not what I asked") are flagged as frustration.
- **Try it:** in one shop chat, ask about order 4471, then reply _"No, that's not what I asked."_ **Sessions** shows the chat with **1 frustrated**.
- **Best use:** frustrated sessions are failures that never throw an error. Read a few every week.

### End-user feedback

- **What it does:** thumbs up/down from your users, attached to the run. It uses a browser-safe `feedback` key.
- **Try it:** create a **Feedback** key in Settings, set `AGENTSCOPE_FEEDBACK_KEY` and restart the shop. Its 👍/👎 buttons then show up on the runs.

### Alerts

- **What it does:** sends alerts for error-rate spikes, cost spikes, eval score drops and a daily digest, to Slack or a webhook.
- **Try it:** **Settings → Alerts → + Add alert → Cost per trace spike** with your webhook, then **Send test**.

## Understand why

### Why did this fail?

- **What it does:** Claude reads the whole run and answers with:
  - a one-line summary
  - the **culprit step** (the root cause, not where the error surfaced)
  - the cause and a confidence
  - a **suggested fix**
- **Try it:** on the `4471` run, press **Why did this fail?** (or `w`).
- **Best use:** if the fix is a prompt or model change, **Replay with this fix** opens a replay already filled in.

### Prompts

- **What it does:** finds every system-prompt version in your traffic (no setup needed) and shows each version's runs, errors, cost and latency.
- **Try it:** restart the shop with `SHOP_SYSTEM_PROMPT="…"`, chat once, and **Prompts** shows v1 and v2 side by side.

### Spend less

- **What it does:** cost advice from your real calls. For example: "this 3k-token prompt repeats on every call → turn on prompt caching", or "short answers on Opus → try a smaller model".
- **Try it:** **Home**, then scroll down.

## Test a fix on real runs

### Replay

- **What it does:** re-runs one Claude step with your edit (prompt, model, max tokens). Tools are **not** called again: the recorded results are reused, so nothing real happens (no orders, refunds or emails). It costs one Claude call.
- **Try it:**
  1. On the `4471` run, click the **last claude-opus-5-5 step**.
  2. Click **↻ Replay from here** and add to the system prompt: _"If a tool returns an error, tell the customer plainly."_
  3. Click **Replay with changes**.
  4. **Compare** shows the old and new answers side by side.
- **Statuses:**
  - **Completed:** the replay finished.
  - **Diverged:** the new prompt called a tool the original never did, so there was no recorded result and the replay stopped.
  - **Hit turn limit:** more than 10 turns.
- **Ship it:** replay proves the fix. To make it live, copy the prompt into your code (for the shop: `examples/gear-shop/src/concierge.ts`).

### Batch replay

- **What it does:** tests one fix on up to 50 real runs. Each comes back **Fixed**, **Broke**, **Changed**, **Same** or **Diverged**.
- **Try it:** **Issues → open one → ↻ Replay runs with a fix**, or **Prompts → ↻ Try an edit**.
- **Best use:** before shipping any prompt change, check it on 20+ real runs.

## Stop it coming back

### Datasets

- **What it does:** test cases (an input plus the expected answer or tools).
- **Try it:**
  1. **Datasets → New dataset** named `shop`, then **Import** `examples/gear-shop/evals/shop.jsonl`.
  2. On any run, **+ Dataset** saves that step as a new case.
- **Best use:** every real failure you fix becomes a case, so it can't silently come back.

### Evals, experiments and the CI gate

- **What it does:** `agentscope eval run` runs your agent on a dataset and scores each case. Scorers:
  - exact / contains / regex / JSON checks
  - **tool scorers:** `tool_called`, `tool_sequence`, `tool_success`
  - an **LLM judge**
- **Try it:**
  1. Run `pnpm example:shop:eval --name baseline`.
  2. Run it again with `SHOP_SYSTEM_PROMPT="Always start a return when asked." pnpm example:shop:eval --name v2 --baseline "" --fail-on "score<-0.05"`. It exits 1 when quality drops.
  3. **Experiments → select both → Compare A ↔ B** shows which cases regressed.
- **Best use:** run it in CI on every PR with `--baseline main`. [CLI & CI](ci.md)

### Review queue

- **What it does:** humans grade runs with the keyboard: `g` good, `b` bad, `n` note, `s` skip. Graded runs can feed a dataset.
- **Try it:** **Review → source: failed runs → Add**, then grade with the keys. **Review later** on any trace adds that run.

### Online scoring

- **What it does:** an LLM judge with your rubric grades a sample of live production runs automatically, and scores show on each trace.
- **Try it:** **Settings → Online scoring**: name _Helpful_, sample 100%, rubric _"Answers the customer's question."_ New shop runs get a **Helpful NN%** badge.
- **Best use:** sample 5–10% in production to watch quality without reviewing by hand. Pair it with a score-drop alert.

## Work faster

- **⌘K** jumps to any page, filter or project; **?** lists every shortcut; **[** collapses the sidebar.
- **Read API & MCP:** a read-only key lets scripts, Claude Code or Cursor read your issues, traces and sessions. [Read API & MCP](api-mcp.md)
- **Claude Code skill:** `pnpm agentscope skill install` teaches Claude Code to add tracing and evals to your project. [Claude Code](claude.md)

## Privacy and data

- **What's there:**
  - **PII redaction** (emails, phone numbers, cards and keys masked before storage)
  - **Retention** (auto-delete after N days)
  - **Delete a user's data** (GDPR)
  - provider keys encrypted at rest, and API keys stored only as hashes
- **Where:** **Settings**. [Security](security.md)
