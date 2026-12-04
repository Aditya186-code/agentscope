# Next features: components, Claude Code team view, fix loop

Three features in order. Each one is a PR with tests and docs. The gateway is planned separately in `docs/design/gateway.md` and comes later.

## What we have today (Dec 2026)

- **Claude Code / Agent SDK traces** arrive over OTLP (`apps/ingest/src/otlp/map.ts`): interaction → agent, llm_request → llm, tool → tool. Sub-agent spans already nest under their Agent tool span.
- **MCP calls** from `wrapMcpClient` become tool spans with `mcp.server`.
- **Problem:** there is no way to see failures, timing and usage per skill, sub-agent, MCP server or tool. Claude Code traces are grouped by an anonymous `user.id`, not a person, and the repo isn't recorded.
- **Fix pieces exist but aren't joined up:** issue → explanation (`fix.system/model`) → batch replay with verdicts → compare. Nothing turns a proven fix into a change in the user's code.

What Claude Code sends (per its monitoring docs, Dec 2026):

- `claude_code.tool` carries `tool_name`. The Skill tool also carries `skill_name` and the Agent/Task tool carries `subagent_type`, but both only when `OTEL_LOG_TOOL_DETAILS=1`. MCP tools are named `mcp__<server>__<tool>`.
- Every span also carries `agent_id` and `parent_agent_id`.
- `user.email`, `organization.id`, `terminal.type` and `app.entrypoint` arrive as standard attributes.
- The repo arrives as `vcs.repository.name` / `vcs.owner.name` only with `OTEL_METRICS_INCLUDE_REPOSITORY=1`. Otherwise use `OTEL_RESOURCE_ATTRIBUTES=repo=<name>`.
- `claude_code.tool.blocked_on_user` = time spent waiting for a permission prompt (`decision` = accept/reject).

## 1. Components: skills, sub-agents, MCP servers, tools (first)

**Data.** A new span column `component`, written as `kind:name`. The kind is one of `skill`, `agent`, `mcp`, `tool`. It's derived once, in `mergeEvents`, by a pure function `componentOf(span)` in `packages/db/src/components.ts`, so every source gets the same value. The rules, first match wins:

| Source                                                                             | Component                             |
| ---------------------------------------------------------------------------------- | ------------------------------------- |
| attribute `skill.name` / `skill_name` (Claude Code Skill tool, SDK `skill()`)      | `skill:<name>`                        |
| attribute `subagent_type` / `agent.name` (Claude Code Agent/Task tool, SDK)        | `agent:<name>`                        |
| tool named `Skill` / `Agent` / `Task` without details                              | `skill:(unnamed)` / `agent:(unnamed)` |
| attribute `mcp.server` / `mcp_server.name`, or a tool name `mcp__<server>__<tool>` | `mcp:<server>`                        |
| non-root `agent` span (nested SDK `trace()`, OTel `invoke_agent`, A2A)             | `agent:<span name>`                   |
| any other tool span                                                                | `tool:<name>`                         |
| llm, custom and root spans                                                         | none                                  |

Storage:

- PG: column + migration.
- CH: `ALTER … ADD COLUMN component SimpleAggregateFunction(anyLast, Nullable(String))`. Existing rows stay null, and that's fine.

**Store.**

- `getComponents(projectId, {since, until, kind?, env})` returns rows `{component, kind, name, calls, errors, traces, p50Ms, p95Ms, lastError, lastSeen}`, sorted by errors then calls, capped at 200. It runs in both stores and must stay < 200 ms at 1M spans in `bench:read`.
- `getComponentDaily(projectId, component, range)` feeds the sparkline and chart.
- New `TraceFilters.component` means "the trace has a span with this component", and `status:error` combined with it means that span failed. Query key: `component:mcp:github`, alias `skill:x` → `component:skill:x`.

**SDK.**

- `as.skill(name, fn)` and `as.subagent(name, fn)` helpers set the attributes (the Python SDK gets the same).
- `wrapMcpClient` already sets `mcp.server`.

**UI.**

- New page **Tools & skills** (`/tools`), sidebar group "Monitor", palette entry. It has:
  - a Segmented filter: All · Skills · Sub-agents · MCP · Tools
  - a table: name + kind badge, calls, failure rate (bar + %), p95, a 14-day trend, last error
  - a click on a row opens `/traces?q=component:…`, and the failure % opens the same view with `status:error`
- Home gets a "Failing tools & skills" card (top 5), shown only when there's data.
- The trace tree shows a small kind badge on component spans.

**Alerts.** A new alert metric, `component_failure_rate`: "Any skill/tool/MCP server fails more than X% (min N calls) in the window", with the component named in the message. It reuses the existing 60 s checker.

**Tests:**

- `componentOf` unit table
- the merge test
- `getComponents` and the `component` filter via `makeStores()`
- the alert metric
- the OTLP map test with `mcp__github__create_issue` and `Skill` + `skill_name`
- an e2e that sends a trace with three components and checks that the Tools page shows them, with a working click-through

## 2. Claude Code team view (second)

**Data.**

- In the OTLP map, for `claude_code.*` spans the user becomes `user.email` (falling back to `user.id`), and that is read from span **or resource** attributes.
- The repo becomes the tag `repo:<owner/name>`, taken from `vcs.repository.*` or `OTEL_RESOURCE_ATTRIBUTES` `repo=`.
- `terminal.type` and `app.entrypoint` are copied into attributes.
- No new columns: tags and user already exist and can be filtered.

**Store.** `getCodingUsage(projectId, range)` covers root spans named `claude_code.interaction` (Claude Code and the Agent SDK). It returns:

- totals: prompts, sessions, developers, cost, tokens, tool calls, failed tool calls, time blocked on permission, rejected permissions
- `byUser`: cost, prompts, sessions, failed tools, top model, last active
- `byRepo`
- `daily` cost

It runs in both stores and is benched.

**UI.** New page **Claude Code** (`/claude-code`), sidebar "Monitor":

- **KPI row:** spend, prompts, active developers, tool failure rate, time waiting on permission.
- **Charts:** a `TimeChart` of daily cost and a breakdown by model.
- **Tables:** developers (cost/prompt, failure rate) and repos.
- **Components block:** top skills, MCP servers and sub-agents, reusing feature 1 filtered to Claude Code traces.
- Every number links to the traces behind it.
- **Empty state:** a setup snippet with the env vars, including `OTEL_LOG_TOOL_DETAILS=1` (for skill and sub-agent names) and the repo attribute.

Docs: update `docs/guide/claude.md`.

**Tests:**

- map test (email, repo tag)
- store test
- e2e: send claude_code spans, then check that the page shows the developer and repo

## 3. Fix loop (third)

The goal is to go from "issue" to "fix proven on real failed runs" to "change merged in your repo" in a few clicks.

1. **Try the suggested fix.** If the explanation has `fix.system` / `fix.model`, the issue page shows **Test this fix on N runs**. It starts a batch replay from source `issue:<id>` with those edits, so the user never has to retype them. Otherwise the button opens `/replays/new?issue=` prefilled with the current system prompt.
2. **Verdict → proven fix.** On a batch result with at least one "fixed" and nothing "broke", a **Ship this fix** panel appears. It shows the old → new prompt diff, the model change, and the score (fixed 4/5, broke 0).
3. **Ship it**, which does three things:
   - **Save as regression tests:** adds the issue's runs to a dataset (`issue-<short id>-regressions`). Input = the run input; expected = the fixed replay's output, which can be edited later. CI (`agentscope eval run`) then keeps the fix from regressing.
   - **Hand off to the code:** creates a "fix" record (`fixes` table: issue, batch, edits, prompt diff, score, status `proposed → applied → verified`). The MCP server gets `list_fixes` and `get_fix`, and the Claude Code skill learns "apply a proven AgentScope fix". Claude Code finds where the prompt lives in the user's repo (prompt version attribute, file search), edits it, runs the eval and opens the PR, all on the user's machine with their git login. The dashboard shows the copy-ready command `claude "apply AgentScope fix <id>"`.
   - **Mark issue as fixing:** links the fix. When the next deploy's runs stop matching the issue, the fix becomes **verified**. If the issue regresses, the existing regression detection reopens it and the fix is flagged.
4. **Fixes list** on the issue page and a `/fixes` section inside Issues (no new sidebar item), with each fix's status.

**Tests:**

- pure `proposeFix(batch, verdicts)` + diff
- the `fixes` db functions
- the MCP tool tests in `packages/cli`
- the dataset creation action
- e2e: issue with a stored explanation → test the fix (mock replay) → ship → the dataset exists and the fix is listed

## Budgets

- Every page stays < 150 KB first load. New pages are server-rendered and have no new client libraries.
- Store queries stay < 200 ms on 1M spans.
- Ingest is unchanged on the hot path: `componentOf` runs in the worker.
