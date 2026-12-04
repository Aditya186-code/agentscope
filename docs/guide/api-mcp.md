# Read API & MCP server

Read your project's issues, traces and sessions from scripts, or let a coding agent (Claude Code, Cursor) debug your agent with them.

## Read-only keys

Create one under **Settings → API keys → Read-only (API, MCP)**. Keys have one scope:

| Key type  | Can                                         | Can't       |
| --------- | ------------------------------------------- | ----------- |
| Ingest    | send spans, run `agentscope eval run` in CI | read traces |
| Read-only | the read API and MCP server below           | send data   |

So the key that lives in your agent's environment can't read your traces, and the key you give a coding agent can't write.

## Read API

Base URL: your dashboard (`http://localhost:3000` locally). Send `Authorization: Bearer <read-only key>`.

| Endpoint                                    | Returns                                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/issues?status=open`            | issues (`open`, `resolved`, `ignored`)                                                                                                                 |
| `GET /api/v1/issues/:id`                    | one issue and its latest 20 runs                                                                                                                       |
| `GET /api/v1/traces`                        | runs, newest first. Filters: `q`, `status`, `name`, `model`, `tag`, `user`, `session`, `range` (`15m`…`30d`), `cost`, `dur`, `limit` (≤ 200), `cursor` |
| `GET /api/v1/traces/:traceId`               | the span tree (no payloads), detected issues, online scores                                                                                            |
| `GET /api/v1/traces/:traceId/spans/:spanId` | one span with input/output (payloads over 20k chars are clipped; `?full=1` for all)                                                                    |
| `GET /api/v1/sessions?days=7&limit=50`      | conversations                                                                                                                                          |
| `GET /api/v1/fixes?issue=&state=`           | proven fixes (`proposed`, `applied`, `verified`, `recurring`, `dismissed`)                                                                             |
| `GET /api/v1/fixes/:id`                     | one fix: the issue, system prompt diff + full old/new prompt, model change, prompt version, fixed runs, regression dataset                             |

```bash
curl -H "Authorization: Bearer $AGENTSCOPE_READ_KEY" "http://localhost:3000/api/v1/traces?status=error&range=24h"
```

Errors: `401` (missing, wrong or ingest-scoped key), `404`, `500`, as `{"error": "..."}`.

## MCP server

`agentscope mcp` is a stdio MCP server over the read API. Tools: `list_issues`, `get_issue`, `list_traces`, `get_trace` (a compact span tree with timings, models, costs and errors), `get_span`, `list_sessions`, `list_fixes`, `get_fix`. It's read-only. With the Claude Code skill (`agentscope skill install`), `claude "apply AgentScope fix <id>"` finds the prompt in your repo, applies a proven fix, runs its regression dataset and opens a PR.

Claude Code, from your AgentScope checkout:

```bash
claude mcp add agentscope \
  -e AGENTSCOPE_API_KEY=as_live_... \
  -e AGENTSCOPE_URL=http://localhost:3000 \
  -- pnpm --silent --dir /path/to/agentscope agentscope mcp
```

Other clients (Cursor, Claude Desktop) take the same command in their MCP JSON config:

```json
{
  "mcpServers": {
    "agentscope": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/agentscope", "agentscope", "mcp"],
      "env": { "AGENTSCOPE_API_KEY": "as_live_...", "AGENTSCOPE_URL": "http://localhost:3000" }
    }
  }
}
```

Then ask: _"What's broken in my support agent? Find the failing step and fix the prompt."_ The agent goes `list_issues` → `get_issue` → `get_trace` → `get_span`.

## Claude Code skill

The MCP server gives Claude Code the tools; the AgentScope skill teaches it how to use them: start from issues, read the failing span, look one step earlier for the real cause, check 2–3 more runs, fix the prompt or tool, then verify with an eval. From your agent's repo:

```bash
pnpm --silent --dir /path/to/agentscope agentscope skill install          # ./.claude/skills/agentscope
pnpm --silent --dir /path/to/agentscope agentscope skill install --user   # ~/.claude/skills (every project)
```

Claude Code picks it up when you ask about failing or slow runs. The file is `packages/cli/skill/SKILL.md`; edit your copy freely.
