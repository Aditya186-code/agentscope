---
name: agentscope
description: Debug and improve an AI agent using its AgentScope traces. Use when the user asks what is broken in their agent, why a run failed, why a run was slow or expensive, wants to fix a prompt or tool from real runs, or says "apply AgentScope fix <id>". Needs the `agentscope` MCP server (tools list_issues, get_issue, list_traces, get_trace, get_span, list_sessions, list_fixes, get_fix).
---

# Debugging an agent with AgentScope

AgentScope records every run of the user's agent as a trace: a tree of spans (agent → LLM calls → tool calls) with inputs, outputs, timings, tokens, cost and errors. It groups failures into issues, like Sentry. The `agentscope` MCP server gives you read-only access.

If the `agentscope` tools are missing, tell the user to add the server (read-only key from Settings → API keys):

```bash
claude mcp add agentscope -e AGENTSCOPE_API_KEY=as_live_... -e AGENTSCOPE_URL=http://localhost:3000 \
  -- pnpm --silent --dir /path/to/agentscope agentscope mcp
```

## Workflow

1. **Find the problem.**
   - "What's broken?" → `list_issues` (open by default), pick the issue with the most runs or the newest.
   - A specific symptom → `list_traces` with filters: `status: "error"`, `range: "24h"`, `name` (agent), `user`, `session`, `q` (text in any input/output/error; `input:`/`output:` prefixes), `cost` (min USD), `dur` (min seconds).
2. **Understand it.** `get_issue` explains what the detector means and lists recent trace ids. `get_trace` shows the span tree with timings, models, costs and errors.
3. **Read the failing step.** `get_span` on the span that errored or first went wrong. Compare the LLM's input (system prompt, messages, tool results) with its output. The root cause is often one step _before_ the visible error: a tool that returned an error string the model ignored, a missing field in a tool result, a truncated response (`max_tokens`), or a prompt that allows the wrong action.
4. **Check it's not a one-off.** Open 2–3 more traces from the same issue and confirm they fail the same way.
5. **Fix the code or prompt** in the user's repo: the system prompt, the tool's error handling, the tool schema, `max_tokens`, or a loop guard. Quote the trace id and span you based the fix on.
6. **Verify.** If the project has an eval dataset, suggest `pnpm agentscope eval run --dataset <name> --entry <file> --baseline main --fail-on "score<-0.05"`. Otherwise ask the user to rerun the agent and check the issue stops getting new runs.

## Applying a proven fix ("apply AgentScope fix <id>")

A fix in AgentScope was already tested: the issue's failed runs were replayed with the change, and it fixed some and broke none. Your job is to put it in the code.

1. `get_fix <id>`. It returns the issue, `systemPromptDiff`, `oldSystemPrompt` / `newSystemPrompt`, a `model` change, the `promptVersion` (if the prompt was versioned), the runs it fixed, and a `regressionDataset` with an eval command. No id given? `list_fixes` with `state: "proposed"` and ask which one.
2. **Find where the prompt lives.** Search the repo for a distinctive line of `oldSystemPrompt` (a full sentence, not a common word). It may be a string literal, a template, a `.md`/`.txt` file or a prompt registry entry. If `promptVersion` is set and looks like a name (not 8 hex characters), the code sets it as the `prompt.version` attribute: search for it. For a model change, find where the agent sets its model.
3. **Make the change** from `systemPromptDiff`: change only the lines it changes, keep the code's formatting (string concatenation, template variables). If the old prompt in the repo already differs from `oldSystemPrompt`, stop and show the user the difference.
4. **Verify.** If `regressionDataset` is set, run its eval command with the agent's entry file (ask the user if you can't find it). Otherwise run the project's tests.
5. **Open a PR** (branch, commit, push, PR) with the issue title, `fixed N/total, broke 0`, and links to two fixed runs (`<AGENTSCOPE_URL>/traces/<traceId>`). Then tell the user to mark the fix applied in the dashboard (`<AGENTSCOPE_URL>/issues/fixes`) with the PR link. That resolves the issue, so a new run reopens it, and the fix shows as verified after a day without runs.

## Issue kinds (the label in brackets in `list_issues`)

| Kind                      | Usually means                                            | Look at                                                |
| ------------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| Error                     | an exception in a span                                   | the first span with `error`                            |
| Swallowed tool error      | a tool returned an error and the agent carried on        | the tool span's output, then the next LLM input        |
| Tool loop                 | the same tool called with the same input again and again | LLM outputs around the repeats; missing stop condition |
| Runaway run               | far more steps than usual                                | the agent loop limit                                   |
| Truncated response        | the model hit `max_tokens`                               | the LLM span's `stop_reason` and `max_tokens`          |
| Unknown tool              | the model called a tool that isn't defined               | tool definitions vs the prompt                         |
| Stuck run / Expensive run | slow or costly compared with the agent's normal          | the longest / costliest spans in `get_trace`           |

## Tips

- Keep answers concrete: name the trace id, span name and the exact text that caused the problem.
- `get_span` clips payloads over 20k characters; say so if the clip may hide the cause.
- The tools are read-only. You can't resolve issues or delete data; tell the user to do it in the dashboard (`<AGENTSCOPE_URL>/issues`).
- Session questions ("the conversation went wrong after a few turns") → `list_sessions`, then `list_traces` with `session`.
