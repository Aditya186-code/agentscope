/**
 * AgentScope MCP server (stdio, JSON-RPC 2.0, newline-delimited). Read-only: lets a coding
 * agent (Claude Code, Cursor) pull issues, traces, spans and sessions through the read API.
 * No SDK dependency: the protocol subset needed is ~4 methods.
 */

export const MCP_PROTOCOL_VERSION = "2025-06-18";

export type Json = Record<string, unknown>;
export type ReadFetch = (path: string) => Promise<unknown>;

interface Tool {
  name: string;
  description: string;
  inputSchema: Json;
  run: (args: Json, get: ReadFetch) => Promise<string>;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const enc = encodeURIComponent;
const j = (v: unknown) => JSON.stringify(v, null, 1);

interface TreeSpan {
  id: string;
  parentId: string | null;
  name: string | null;
  type: string | null;
  status: string | null;
  errorMessage: string | null;
  model: string | null;
  startTime: string | null;
  endTime: string | null;
  costUsd: string | number | null;
}

/** Compact, indented span tree: cheaper for an LLM to read than raw JSON. */
export function renderTree(spans: TreeSpan[]): string {
  const kids = new Map<string | null, TreeSpan[]>();
  const ids = new Set(spans.map((s) => s.id));
  for (const s of spans) {
    const p = s.parentId && ids.has(s.parentId) ? s.parentId : null;
    kids.set(p, [...(kids.get(p) ?? []), s]);
  }
  const lines: string[] = [];
  const walk = (parent: string | null, depth: number) => {
    const list = (kids.get(parent) ?? []).sort((a, b) =>
      String(a.startTime).localeCompare(String(b.startTime)),
    );
    for (const s of list) {
      const ms =
        s.startTime && s.endTime
          ? `${Date.parse(s.endTime) - Date.parse(s.startTime)}ms`
          : "running";
      const bits = [
        `${s.type ?? "span"} ${s.name ?? "(unnamed)"}`,
        s.model,
        ms,
        s.costUsd != null && Number(s.costUsd) > 0 ? `$${Number(s.costUsd).toFixed(4)}` : null,
        s.status === "error" ? `ERROR: ${s.errorMessage ?? ""}` : null,
      ].filter(Boolean);
      lines.push(`${"  ".repeat(depth)}- [${s.id}] ${bits.join(" · ")}`);
      if (lines.length > 2000) return;
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  return lines.join("\n");
}

export const TOOLS: Tool[] = [
  {
    name: "list_issues",
    description:
      "List detected agent issues (errors, tool loops, swallowed tool errors, runaway runs, truncation, unknown tools, stuck or expensive runs), grouped like Sentry issues. Start here when asked what is broken.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", enum: ["open", "resolved", "ignored"] } },
    },
    run: async (a, get) => {
      const r = (await get(`/api/v1/issues${qs({ status: str(a.status) })}`)) as {
        issues: Json[];
      };
      if (r.issues.length === 0) return "No issues.";
      return r.issues
        .map(
          (i) =>
            `- ${i.id} [${i.kindLabel}] ${i.title} · agent ${i.agent} · ${i.count} runs · last ${i.lastSeen} · latest trace ${i.lastTraceId}`,
        )
        .join("\n");
    },
  },
  {
    name: "get_issue",
    description:
      "One issue: what the detector means, where it happens, and its latest runs (trace ids).",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    run: async (a, get) => j(await get(`/api/v1/issues/${enc(String(a.id))}`)),
  },
  {
    name: "list_traces",
    description:
      "Search recent runs (traces), newest first. Filters: q (text in the run name or any step's input/output/error; prefix input: or output: to narrow), status ok|error, name (agent), model, tag, user, session, range 15m|1h|24h|7d|30d, cost (min USD), dur (min seconds).",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string" },
        status: { type: "string", enum: ["ok", "error"] },
        name: { type: "string" },
        model: { type: "string" },
        tag: { type: "string" },
        user: { type: "string" },
        session: { type: "string" },
        range: { type: "string", enum: ["15m", "1h", "24h", "7d", "30d"] },
        cost: { type: "number" },
        dur: { type: "number" },
        limit: { type: "number", description: "default 20, max 200" },
      },
    },
    run: async (a, get) => {
      const r = (await get(`/api/v1/traces${qs({ limit: 20, ...a })}`)) as {
        traces: Json[];
        nextCursor: string | null;
      };
      if (r.traces.length === 0) return "No traces match.";
      return r.traces
        .map(
          (t) =>
            `- ${t.traceId} ${t.name} · ${t.status} · ${t.startTime} · ${t.durationMs ?? "?"}ms · ${t.spanCount} spans · $${Number(t.costUsd ?? 0).toFixed(4)}`,
        )
        .join("\n");
    },
  },
  {
    name: "get_trace",
    description:
      "A run's span tree (agent → LLM calls → tools) with timings, models, costs and errors, plus detected issues and online scores. Use get_span for a step's input/output.",
    inputSchema: {
      type: "object",
      properties: { traceId: { type: "string" } },
      required: ["traceId"],
    },
    run: async (a, get) => {
      const r = (await get(`/api/v1/traces/${enc(String(a.traceId))}`)) as {
        spans: TreeSpan[];
        issues: Json[];
        scores: Json[];
      };
      const parts = [renderTree(r.spans)];
      if (r.issues.length)
        parts.push(`Issues:\n${r.issues.map((i) => `- ${i.id} ${i.title}`).join("\n")}`);
      if (r.scores.length)
        parts.push(
          `Scores:\n${r.scores.map((s) => `- ${s.rule}: ${Math.round(Number(s.score) * 100)}% (${s.reason ?? ""})`).join("\n")}`,
        );
      return parts.join("\n\n");
    },
  },
  {
    name: "get_span",
    description:
      "One step of a run with its full input and output (the LLM request/response, tool arguments/result). Large payloads are clipped.",
    inputSchema: {
      type: "object",
      properties: { traceId: { type: "string" }, spanId: { type: "string" } },
      required: ["traceId", "spanId"],
    },
    run: async (a, get) =>
      j(await get(`/api/v1/traces/${enc(String(a.traceId))}/spans/${enc(String(a.spanId))}`)),
  },
  {
    name: "list_sessions",
    description:
      "Recent multi-turn conversations (runs sharing a session id) with turns, errors and cost.",
    inputSchema: {
      type: "object",
      properties: { days: { type: "number" }, limit: { type: "number" } },
    },
    run: async (a, get) =>
      j(await get(`/api/v1/sessions${qs({ days: a.days, limit: a.limit ?? 20 })}`)),
  },
  {
    name: "list_fixes",
    description:
      "Fixes proven by replaying an issue's failed runs (new system prompt and/or model; fixed N, broke 0). State: proposed (not in the code yet), applied, verified (issue stopped), recurring (issue came back), dismissed.",
    inputSchema: {
      type: "object",
      properties: {
        issue: { type: "string", description: "Only fixes for this issue id" },
        state: {
          type: "string",
          enum: ["proposed", "applied", "verified", "recurring", "dismissed"],
        },
      },
    },
    run: async (a, get) => {
      const r = (await get(`/api/v1/fixes${qs({ issue: str(a.issue), state: str(a.state) })}`)) as {
        fixes: Json[];
      };
      if (r.fixes.length === 0) return "No fixes.";
      return r.fixes
        .map(
          (f) =>
            `- ${f.id} [${f.state}] ${f.issueTitle} · agent ${f.agent} · changes ${(f.changes as string[]).join(" + ")} · fixed ${f.fixed}/${f.total}, broke ${f.broke}`,
        )
        .join("\n");
    },
  },
  {
    name: "get_fix",
    description:
      "One fix, ready to apply: the issue, the system prompt diff (and the full old/new prompt), the model change, the prompt version, runs it fixed, and the regression dataset + eval command to verify it.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    run: async (a, get) => j(await get(`/api/v1/fixes/${enc(String(a.id))}`)),
  },
];

/** Handles one JSON-RPC message; returns the response (or null for notifications). */
export async function handleMessage(msg: Json, get: ReadFetch): Promise<Json | null> {
  const id = msg.id as string | number | undefined;
  if (id === undefined) return null; // notification (e.g. notifications/initialized)
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (msg.method) {
    case "initialize": {
      const asked = (msg.params as Json | undefined)?.protocolVersion;
      return ok({
        protocolVersion: typeof asked === "string" ? asked : MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "agentscope", version: "0.1.0" },
        instructions:
          "AgentScope: observability for AI agents. To debug an agent: list_issues → get_issue → get_trace on a latest trace → get_span on the failing step. To apply a fix proven in the dashboard: get_fix <id>.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({
        tools: TOOLS.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
        })),
      });
    case "tools/call": {
      const p = (msg.params ?? {}) as { name?: string; arguments?: Json };
      const tool = TOOLS.find((t) => t.name === p.name);
      if (!tool) return err(-32602, `Unknown tool: ${p.name}`);
      try {
        return ok({ content: [{ type: "text", text: await tool.run(p.arguments ?? {}, get) }] });
      } catch (e) {
        return ok({
          isError: true,
          content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }],
        });
      }
    }
    default:
      return err(-32601, `Method not found: ${msg.method}`);
  }
}

/** The read API over fetch, with friendly errors. */
export function readFetch(baseUrl: string, apiKey: string, f: typeof fetch = fetch): ReadFetch {
  const base = baseUrl.replace(/\/$/, "");
  return async (path) => {
    const res = await f(`${base}${path}`, { headers: { authorization: `Bearer ${apiKey}` } });
    if (res.status === 401)
      throw new Error("AgentScope rejected the key: use a read-only key (Settings → API keys).");
    if (res.status === 404) throw new Error("Not found in this project.");
    if (!res.ok) throw new Error(`AgentScope API error: HTTP ${res.status}`);
    return res.json();
  };
}

/** Runs the stdio loop until stdin closes. Logs go to stderr only (stdout is the protocol). */
export async function serveStdio(get: ReadFetch) {
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let msg: Json;
    try {
      msg = JSON.parse(line);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      continue;
    }
    handleMessage(msg, get).then(
      (res) => {
        if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
      },
      (e) => console.error("mcp:", e),
    );
  }
}
