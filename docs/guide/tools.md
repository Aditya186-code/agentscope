# Tools, skills & MCP

The **Tools & skills** page (`/tools`) lists everything your agents called: each skill, sub-agent, MCP server and tool. For each one you see:

- how often it was called
- how often it failed, and the last error
- how long it took (p50 · p95)
- for sub-agents, what their own LLM calls cost
- a 14-day trend

Click a row to open the runs that used it. Click the failure rate to see only the runs where it failed.

## How calls are grouped

Every non-root span gets at most one **component**, written as `kind:name`. The first rule that matches wins:

| Span                                                                                 | Component      |
| ------------------------------------------------------------------------------------ | -------------- |
| attribute `skill.name` or `skill_name`, or a tool named `Skill`                      | `skill:<name>` |
| attribute `subagent_type` or `agent.name`, or a tool named `Agent` / `Task`          | `agent:<name>` |
| attribute `mcp.server` or `mcp_server.name`, or a tool named `mcp__<server>__<tool>` | `mcp:<server>` |
| a nested agent span (a `trace()` inside a trace, OTel `invoke_agent`)                | `agent:<name>` |
| any other tool span                                                                  | `tool:<name>`  |

LLM spans and root spans are never components. MCP tools are grouped by server, so `mcp__github__create_issue` and `mcp__github__list_prs` both count toward `mcp:github`.

**Claude Code and the Agent SDK** send all of this already. They only include skill and sub-agent names when `OTEL_LOG_TOOL_DETAILS=1` is set; without it, those calls show up as `skill:(unnamed)` and `agent:(unnamed)`. A tool's outcome and run time come from its `claude_code.tool.execution` child span. The tool span itself also includes the time spent waiting on a permission prompt. Setup: [Claude Code](claude.md).

**TypeScript SDK:**

```ts
await as.skill("refunds", async () => {
  /* … */
}); // skill:refunds
await as.trace("billing-agent", async () => {
  /* … */
}); // nested: agent:billing-agent
const mcp = wrapMcpClient(client); // mcp:<server name>
```

**Python SDK, or any OpenTelemetry span:** set the `skill.name`, `agent.name` or `mcp.server` attribute on the span.

## Search

The Traces query bar understands the same names:

- `skill:pdf`
- `mcp:github`
- `subagent:Explore`
- `tool:Bash`
- `uses:mcp:github`

Combined with `status:error`, it shows only the runs where that component itself failed.

## Alerts

Under **Settings → Alerts**, choose **A tool, skill or MCP server fails more than … % of calls**.

- **What it checks:** every minute, the worst production component over the window.
- **Minimum calls:** a component only counts if it was called at least the rule's minimum number of times (5 by default).
- **The message:** names the component and its last error, and links to this page.

## Older data

Spans recorded before this feature have no component. To fill them in once (both stores), run:

```
pnpm db:backfill-components
```

The script is safe to re-run.
