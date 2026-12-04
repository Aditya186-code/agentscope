/**
 * Components: the skills, sub-agents, MCP servers and tools an agent used. Each span gets
 * at most one, as `kind:name`, derived once when it is written (see `mergeEvents`), so the
 * SDK, OTLP and Claude Code all land on the same values.
 */

export const COMPONENT_KINDS = ["skill", "agent", "mcp", "tool"] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/** Max stored length (kind + ":" + name). */
const MAX = 200;
const UNNAMED = "(unnamed)";

const make = (kind: ComponentKind, name: string | undefined) =>
  `${kind}:${(name?.trim() || UNNAMED).replace(/\s+/g, " ")}`.slice(0, MAX);

/** `mcp__github__create_issue` → `github` (Claude Code / Agent SDK MCP tool names). */
export function mcpServerOf(toolName: string | undefined): string | undefined {
  const m = /^mcp__(.+?)__.+$/.exec(toolName ?? "");
  return m?.[1];
}

export interface ComponentInput {
  type?: string | null;
  name?: string | null;
  parentId?: string | null;
  attributes?: Record<string, string> | null;
}

/**
 * First match wins:
 * - `skill.name` / `skill_name` attribute, or a tool named `Skill` → skill
 * - `subagent_type` / `agent.name` attribute, or a tool named `Agent`/`Task` → agent
 * - `mcp.server` / `mcp_server.name` attribute, or a tool named `mcp__<server>__<tool>` → mcp
 * - a non-root agent span (nested `trace()`, OTel `invoke_agent`) → agent named after the span
 * - any other tool span → tool
 * Root and LLM spans have none; other custom spans only via the attributes above.
 */
export function componentOf(s: ComponentInput): string | null {
  if (!s.parentId || s.type === "llm") return null;
  const a = s.attributes ?? {};
  const name = s.name ?? undefined;
  const skill = a["skill.name"] ?? a.skill_name;
  if (skill || (s.type === "tool" && name === "Skill")) return make("skill", skill);
  const agent = a.subagent_type ?? a["agent.name"];
  if (agent || (s.type === "tool" && (name === "Agent" || name === "Task")))
    return make("agent", agent);
  const server = a["mcp.server"] ?? a["mcp_server.name"] ?? mcpServerOf(name);
  if (server && s.type === "tool") return make("mcp", server);
  if (s.type === "agent" && s.parentId) return make("agent", name);
  if (s.type === "tool") return make("tool", name);
  return null;
}

/** `"mcp:github"` → `{ kind: "mcp", name: "github" }`; null if it isn't a component. */
export function parseComponent(
  value: string | null | undefined,
): { kind: ComponentKind; name: string } | null {
  const i = value?.indexOf(":") ?? -1;
  if (!value || i <= 0) return null;
  const kind = value.slice(0, i) as ComponentKind;
  const name = value.slice(i + 1);
  return COMPONENT_KINDS.includes(kind) && name ? { kind, name } : null;
}
