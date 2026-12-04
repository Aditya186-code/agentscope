/**
 * Sends two weeks of realistic Claude Code traces to AgentScope over OTLP (the same span
 * names and attributes Claude Code exports), for demos of the Claude Code and Tools pages.
 * 4 developers, 3 repos, skills, sub-agents, MCP servers, permission prompts and failures.
 *
 *   AGENTSCOPE_API_KEY=as_live_... pnpm demo:claude-code [--days 14] [--endpoint http://localhost:4000]
 *
 * Deterministic: the same seed gives the same data (but new ids each run).
 */
import { randomBytes } from "node:crypto";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const KEY = process.env.AGENTSCOPE_API_KEY;
const ENDPOINT = arg("endpoint", process.env.AGENTSCOPE_ENDPOINT ?? "http://localhost:4000");
const DAYS = Number(arg("days", "14"));
if (!KEY) throw new Error("Set AGENTSCOPE_API_KEY (an ingest key for the project to fill).");

// Small seeded PRNG (mulberry32) so the demo looks the same every time.
let seed = 20261204;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
const between = (a: number, b: number) => a + rnd() * (b - a);
const hex = (bytes: number) => randomBytes(bytes).toString("hex");

const DEVS = [
  { email: "maya@acme.dev", terminal: "vscode", weight: 4 },
  { email: "sam@acme.dev", terminal: "iTerm.app", weight: 3 },
  { email: "lee@acme.dev", terminal: "cursor", weight: 2 },
  { email: "noor@acme.dev", terminal: "tmux", weight: 1 },
];
const REPOS = ["billing-api", "web-app", "infra"];
const PROMPTS = [
  "fix the failing checkout test",
  "add pagination to the invoices endpoint",
  "review my PR before I merge",
  "why is the deploy job red?",
  "write a migration for the new refunds table",
  "turn this incident into a Linear ticket",
  "summarise the open Sentry errors for billing",
  "refactor the auth middleware",
];

type Attr = { key: string; value: Record<string, unknown> };
const kv = (key: string, v: string | number | boolean): Attr => ({
  key,
  value:
    typeof v === "boolean"
      ? { boolValue: v }
      : typeof v === "number"
        ? Number.isInteger(v)
          ? { intValue: String(v) }
          : { doubleValue: v }
        : { stringValue: v },
});
const nanos = (ms: number) => (BigInt(Math.round(ms)) * 1_000_000n).toString();

interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Attr[];
  status?: { code: number; message?: string };
}

/** Builds one prompt (interaction) as a list of spans. */
function interaction(start: number, sessionId: string, email: string): OtlpSpan[] {
  const traceId = hex(16);
  const rootId = hex(8);
  const spans: OtlpSpan[] = [];
  let t = start + between(50, 200);

  const llm = (parent: string, agentId?: string) => {
    const model = rnd() < 0.7 ? "claude-sonnet-5-5" : "claude-opus-5-5";
    const dur = between(1500, 9000);
    spans.push({
      traceId,
      spanId: hex(8),
      parentSpanId: parent,
      name: "claude_code.llm_request",
      startTimeUnixNano: nanos(t),
      endTimeUnixNano: nanos(t + dur),
      attributes: [
        kv("model", model),
        kv("gen_ai.system", "anthropic"),
        kv("gen_ai.request.model", model),
        kv("input_tokens", Math.round(between(200, 3000))),
        kv("output_tokens", Math.round(between(150, 2500))),
        kv("cache_read_tokens", Math.round(between(8000, 60000))),
        kv("cache_creation_tokens", Math.round(between(0, 4000))),
        kv("success", true),
        kv("session.id", sessionId),
        kv("user.email", email),
        ...(agentId ? [kv("agent_id", agentId)] : []),
      ],
    });
    t += dur;
  };

  /** A tool call: optional permission prompt, then the execution (which may fail). */
  const tool = (
    parent: string,
    name: string,
    extra: Attr[],
    fail: { p: number; error: string },
    runMs: [number, number],
    inner?: (toolId: string) => void,
  ) => {
    const id = hex(8);
    const toolStart = t;
    const children: OtlpSpan[] = [];
    let rejected = false;
    if (!name.startsWith("Read") && rnd() < 0.25) {
      const wait = between(1500, 45_000);
      rejected = rnd() < 0.12;
      children.push({
        traceId,
        spanId: hex(8),
        parentSpanId: id,
        name: "claude_code.tool.blocked_on_user",
        startTimeUnixNano: nanos(t),
        endTimeUnixNano: nanos(t + wait),
        attributes: [
          kv("decision", rejected ? "reject" : "accept"),
          kv("source", rejected ? "user_reject" : "user_temporary"),
          kv("duration_ms", Math.round(wait)),
        ],
      });
      t += wait;
    }
    if (!rejected) {
      const execStart = t;
      if (inner) inner(id);
      const run = Math.max(between(...runMs), t - execStart);
      const failed = rnd() < fail.p;
      children.push({
        traceId,
        spanId: hex(8),
        parentSpanId: id,
        name: "claude_code.tool.execution",
        startTimeUnixNano: nanos(execStart),
        endTimeUnixNano: nanos(execStart + run),
        attributes: [
          kv("success", !failed),
          kv("duration_ms", Math.round(run)),
          ...(failed ? [kv("error", fail.error)] : []),
        ],
      });
      t = execStart + run;
    }
    spans.push(
      {
        traceId,
        spanId: id,
        parentSpanId: parent,
        name: "claude_code.tool",
        startTimeUnixNano: nanos(toolStart),
        endTimeUnixNano: nanos(t),
        attributes: [kv("tool_name", name), kv("tool_use_id", `toolu_${hex(6)}`), ...extra],
      },
      ...children,
    );
    t += between(20, 120);
  };

  const step = (parent: string, agentId?: string) => {
    const r = rnd();
    if (r < 0.22)
      tool(
        parent,
        "Read",
        [kv("file_path", "src/billing/invoice.ts")],
        { p: 0.02, error: "Error:ENOENT" },
        [30, 200],
      );
    else if (r < 0.36)
      tool(
        parent,
        "Edit",
        [kv("file_path", "src/billing/invoice.ts")],
        { p: 0.06, error: "Error:ENOENT" },
        [40, 300],
      );
    else if (r < 0.52)
      tool(
        parent,
        "Bash",
        [kv("full_command", pick(["pnpm test", "pnpm lint", "git status", "pnpm build"]))],
        { p: 0.16, error: "ShellError" },
        [800, 25_000],
      );
    else if (r < 0.62) tool(parent, "Grep", [], { p: 0.01, error: "Error" }, [40, 400]);
    else if (r < 0.7)
      tool(
        parent,
        "mcp__github__create_pull_request",
        [],
        { p: 0.08, error: "MCP error: 422 Validation Failed (a pull request already exists)" },
        [600, 2500],
      );
    else if (r < 0.77)
      tool(
        parent,
        "mcp__linear__get_issue",
        [],
        { p: 0.04, error: "MCP error: issue not found" },
        [300, 1200],
      );
    else if (r < 0.84)
      tool(
        parent,
        "mcp__sentry__search_issues",
        [],
        { p: 0.34, error: "MCP error -32001: Request timed out" },
        [1500, 12_000],
      );
    else if (!agentId && r < 0.92) {
      const skill = pick(["pr-review", "deploy-check", "pdf", "changelog"]);
      const error = {
        "deploy-check": 'kubectl: error: context "prod-eu" not found',
        "pr-review": "gh: GraphQL: Could not resolve to a PullRequest",
        pdf: "pdftotext: command not found",
        changelog: "No commits since last tag",
      }[skill] as string;
      tool(
        parent,
        "Skill",
        [kv("skill_name", skill)],
        { p: skill === "deploy-check" ? 0.22 : 0.03, error },
        [200, 3000],
      );
    } else if (!agentId) {
      const kind = pick(["Explore", "Explore", "code-reviewer", "general-purpose"]);
      const sub = hex(8);
      tool(
        parent,
        "Agent",
        [kv("subagent_type", kind), kv("agent_id", sub)],
        { p: kind === "code-reviewer" ? 0.1 : 0.03, error: "Agent stopped: max turns reached" },
        [2000, 4000],
        (toolId) => {
          const n = 1 + Math.floor(rnd() * 3);
          for (let i = 0; i < n; i++) {
            llm(toolId, sub);
            step(toolId, sub);
          }
        },
      );
    } else tool(parent, "Read", [], { p: 0.02, error: "Error:ENOENT" }, [30, 200]);
  };

  const turns = 2 + Math.floor(rnd() * 5);
  for (let i = 0; i < turns; i++) {
    llm(rootId);
    const tools = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < tools; j++) step(rootId);
  }
  llm(rootId);

  spans.unshift({
    traceId,
    spanId: rootId,
    name: "claude_code.interaction",
    startTimeUnixNano: nanos(start),
    endTimeUnixNano: nanos(t + 50),
    attributes: [
      kv("user_prompt", pick(PROMPTS)),
      kv("session.id", sessionId),
      kv("user.email", email),
      kv("interaction.sequence", 1),
    ],
  });
  return spans;
}

const weighted = DEVS.flatMap((d) => Array(d.weight).fill(d) as (typeof DEVS)[number][]);
const now = Date.now();
let sent = 0;
let traces = 0;
for (let day = DAYS - 1; day >= 0; day--) {
  const sessions = 2 + Math.floor(rnd() * 4);
  for (let s = 0; s < sessions; s++) {
    const dev = pick(weighted);
    const repo = dev.email.startsWith("noor") ? "infra" : pick(REPOS);
    const sessionId = crypto.randomUUID();
    let start = now - day * 86_400_000 - between(1, 10) * 3_600_000;
    if (start > now - 60_000) start = now - between(5, 50) * 60_000;
    const spans: OtlpSpan[] = [];
    const prompts = 1 + Math.floor(rnd() * 4);
    for (let p = 0; p < prompts; p++) {
      const sp = interaction(start, sessionId, dev.email);
      spans.push(...sp);
      start = Number(BigInt(sp[0]?.endTimeUnixNano ?? "0") / 1_000_000n) + between(20_000, 300_000);
      traces++;
    }
    const body = {
      resourceSpans: [
        {
          resource: {
            attributes: [
              kv("service.name", "claude-code"),
              kv("service.version", "2.1.330"),
              kv("terminal.type", dev.terminal),
              kv("vcs.owner.name", "acme"),
              kv("vcs.repository.name", repo),
            ],
          },
          scopeSpans: [{ scope: { name: "com.anthropic.claude_code" }, spans }],
        },
      ],
    };
    const res = await fetch(`${ENDPOINT}/v1/traces`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`ingest answered ${res.status}: ${await res.text()}`);
    sent += spans.length;
  }
}
console.log(`Sent ${traces} Claude Code prompts (${sent} spans) to ${ENDPOINT}.`);
