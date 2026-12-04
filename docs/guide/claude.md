# Claude Code, Agent SDK and Claude Platform

Claude Code, the Claude Agent SDK and the Claude Platform can all export OpenTelemetry traces themselves. Point them at AgentScope's OTLP endpoint and every turn, model call and tool call shows up as a trace, with cost. You don't need the AgentScope SDK for this.

Anthropic marks trace export as **beta**, so span names may change. AgentScope reads the names documented in December 2026 ([Claude Code monitoring](https://code.claude.com/docs/en/monitoring-usage), [Agent SDK observability](https://code.claude.com/docs/en/agent-sdk/observability), [Claude Platform OpenTelemetry](https://platform.claude.com/docs/en/manage-claude/opentelemetry)).

## Claude Code

Set these before starting `claude`, or put them in the `env` block of `.claude/settings.json`:

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1          # traces are beta
export OTEL_TRACES_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://localhost:4000/v1/traces
export OTEL_EXPORTER_OTLP_TRACES_HEADERS="Authorization=Bearer as_live_..."
```

AgentScope only takes traces. Leave `OTEL_METRICS_EXPORTER` and `OTEL_LOGS_EXPORTER` unset, or send them to another backend.

By default, Claude Code sends timing, tokens and tool names, but no content. Turn content on as needed:

| Variable                  | Adds                                                              |
| ------------------------- | ----------------------------------------------------------------- |
| `OTEL_LOG_USER_PROMPTS=1` | your prompt as the input of each turn                             |
| `OTEL_LOG_TOOL_DETAILS=1` | the Bash command or file path as the tool's input                 |
| `OTEL_LOG_TOOL_CONTENT=1` | the tool's output (Bash output, file text, diff), capped at 60 KB |

If nothing arrives, set `CLAUDE_CODE_OTEL_DIAG_STDERR=1` to see exporter errors.

### Team view (`/claude-code`)

Once your team's Claude Code sends traces, the **Claude Code** page shows spend, prompts, developers, failed tool calls and time spent waiting on permission prompts, each compared with the previous window (24h / 7d / 30d). Below that: spend per day, a table per developer and per repo (a row opens those runs), the skills, sub-agents and MCP servers used, and spend by model.

Three extra variables make it more useful. The page tells you which ones are missing:

| Variable                                              | Adds                                                                                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `OTEL_RESOURCE_ATTRIBUTES=user.email=you@company.com` | names the developer (Claude Code already sends `user.email` when you sign in with an account)       |
| `OTEL_METRICS_INCLUDE_REPOSITORY=1`                   | the git repo of each run (`repo:<owner/name>` tag). Or set `OTEL_RESOURCE_ATTRIBUTES=repo=acme/api` |
| `OTEL_LOG_TOOL_DETAILS=1`                             | skill and sub-agent names, so they show up by name instead of as `Skill` / `Agent`                  |

To roll this out to a team, put the variables in the managed settings file (`managed-settings.json`) or a shared `.claude/settings.json`. Use one ingest key per team.

## Claude Agent SDK

Pass the same variables in the SDK's `env` option. In TypeScript, `env` replaces the environment, so spread `process.env`:

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

for await (const msg of query({
  prompt: "Fix the failing test",
  options: {
    env: {
      ...process.env,
      CLAUDE_CODE_ENABLE_TELEMETRY: "1",
      CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: "1",
      OTEL_TRACES_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://localhost:4000/v1/traces",
      OTEL_EXPORTER_OTLP_TRACES_HEADERS: `Authorization=Bearer ${process.env.AGENTSCOPE_API_KEY}`,
    },
  },
})) {
  // …
}
```

In Python, `ClaudeAgentOptions(env={...})` is merged over the inherited environment. Don't use the `console` exporter with the SDK, because stdout is the SDK's message channel.

## Claude Platform (Messages API)

The Anthropic SDKs and the Console can export `anthropic.*` spans. Use `https://<your-ingest-host>/v1/traces` as the OTLP/HTTP endpoint and `Authorization: Bearer as_live_...` as the header. Setup steps are on [Claude Platform OpenTelemetry](https://platform.claude.com/docs/en/manage-claude/opentelemetry). Choose **Full content** if you want prompts and answers in the inspector.

## What you see

| Span                                                      | In AgentScope                                                                                      |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `claude_code.interaction`                                 | agent span (one per prompt); input = your prompt when logged                                       |
| `claude_code.llm_request`                                 | LLM span with model, tokens and cost; errors (`success=false`, `error`) mark it failed             |
| `claude_code.tool`                                        | tool span named after the tool (`Bash`, `Edit`, …); subagents nest under their Agent tool call     |
| `claude_code.tool.execution`, `.blocked_on_user`, `.hook` | custom child spans (time spent running, waiting for permission, in hooks)                          |
| `anthropic.messages.create`                               | LLM span; `gen_ai.usage.input_tokens` includes cache tokens, so those are taken out before pricing |
| `anthropic.tool_use` / `mcp_tool_use` / `custom_tool_use` | tool span with arguments and result                                                                |
| `anthropic.session.turn`                                  | agent span; `anthropic.session.id` becomes the session                                             |
| `anthropic.model_request`, `anthropic.compaction`         | custom child spans without usage                                                                   |

`session.id` (Claude Code) and `anthropic.session.id` group runs into a session on the **Sessions** page.

**Tokens are counted once.** One request can produce a client span (from the SDK or Claude Code) and a server span (from the API) with the same usage. AgentScope prices the outermost one: an API `SERVER` span under another span adds no usage. Exports that only contain API spans (the Console destination) are still priced. Retried deliveries of the same span are stored once.

Model names like `claude-opus-5-5[1m]` are priced as `claude-opus-5-5`.
