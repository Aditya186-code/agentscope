/**
 * Multi-agent graph of one trace: one node per agent (agent spans grouped by name; the
 * root counts as an agent), an edge when an agent calls another one. Every other span
 * belongs to its nearest agent ancestor, so a node sums its own LLM calls, tools and cost.
 */

export interface GraphSpan {
  id: string;
  parentId: string | null;
  name: string | null;
  type: string;
  status: string | null;
  start: number | null;
  end: number | null;
  costUsd: number | null;
}

export interface AgentNode {
  name: string;
  /** Times this agent ran in the trace. */
  runs: number;
  llmCalls: number;
  tools: { name: string; calls: number }[];
  costUsd: number;
  errors: number;
  /** Summed run time of its agent spans. */
  durationMs: number;
  /** First span of this agent (click target). */
  firstSpanId: string;
  firstStart: number;
  /** Layer: 0 = root agent, 1 = agents it calls, … */
  level: number;
}

export interface AgentEdge {
  from: string;
  to: string;
  calls: number;
}

export interface AgentGraph {
  nodes: AgentNode[];
  edges: AgentEdge[];
}

export function buildAgentGraph(spans: GraphSpan[]): AgentGraph {
  const byId = new Map(spans.map((s) => [s.id, s]));
  const isAgent = (s: GraphSpan) => s.type === "agent" || !s.parentId || !byId.has(s.parentId);
  const nameOf = (s: GraphSpan) => s.name || "(unnamed)";

  // Owner agent of each span = nearest agent ancestor (itself for agent spans). Memoized,
  // iterative (deep traces), and cycle-safe.
  const owner = new Map<string, GraphSpan>();
  const ownerOf = (s: GraphSpan): GraphSpan => {
    const path: GraphSpan[] = [];
    let cur: GraphSpan | undefined = s;
    let found: GraphSpan | undefined;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const hit = owner.get(cur.id);
      if (hit) {
        found = hit;
        break;
      }
      path.push(cur);
      if (isAgent(cur)) {
        found = cur;
        break;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    const result = found ?? s;
    for (const p of path) owner.set(p.id, result);
    return result;
  };

  const nodes = new Map<string, AgentNode & { toolMap: Map<string, number> }>();
  const node = (s: GraphSpan) => {
    const name = nameOf(s);
    let n = nodes.get(name);
    if (!n) {
      n = {
        name,
        runs: 0,
        llmCalls: 0,
        tools: [],
        toolMap: new Map(),
        costUsd: 0,
        errors: 0,
        durationMs: 0,
        firstSpanId: s.id,
        firstStart: s.start ?? Number.POSITIVE_INFINITY,
        level: 0,
      };
      nodes.set(name, n);
    }
    if ((s.start ?? Number.POSITIVE_INFINITY) < n.firstStart) {
      n.firstStart = s.start ?? n.firstStart;
      n.firstSpanId = s.id;
    }
    return n;
  };
  const edges = new Map<string, AgentEdge>();

  for (const s of spans) {
    const own = ownerOf(s);
    const n = node(own);
    n.costUsd += s.costUsd ?? 0;
    if (s.status === "error") n.errors++;
    if (s === own) {
      n.runs++;
      if (s.start != null && s.end != null) n.durationMs += Math.max(s.end - s.start, 0);
      // Delegation: the agent that owns this agent's parent called it.
      const parent = s.parentId ? byId.get(s.parentId) : undefined;
      if (parent) {
        const from = nameOf(ownerOf(parent));
        const key = `${from}\u0000${n.name}`;
        const e = edges.get(key) ?? { from, to: n.name, calls: 0 };
        e.calls++;
        edges.set(key, e);
      }
    } else if (s.type === "llm") n.llmCalls++;
    else if (s.type === "tool") {
      const t = nameOf(s);
      n.toolMap.set(t, (n.toolMap.get(t) ?? 0) + 1);
    }
  }

  // Levels by BFS from agents nobody calls (roots), in order of first appearance.
  const list = [...nodes.values()].sort((a, b) => a.firstStart - b.firstStart);
  const called = new Set([...edges.values()].filter((e) => e.from !== e.to).map((e) => e.to));
  const level = new Map<string, number>();
  const queue = list.filter((n) => !called.has(n.name)).map((n) => n.name);
  if (queue.length === 0 && list[0]) queue.push(list[0].name);
  for (const q of queue) level.set(q, 0);
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i] as string;
    for (const e of edges.values()) {
      if (e.from !== from || level.has(e.to)) continue;
      level.set(e.to, (level.get(from) ?? 0) + 1);
      queue.push(e.to);
    }
  }

  return {
    nodes: list.map(({ toolMap, ...n }) => ({
      ...n,
      level: level.get(n.name) ?? 0,
      tools: [...toolMap]
        .map(([name, calls]) => ({ name, calls }))
        .sort((a, b) => b.calls - a.calls),
    })),
    edges: [...edges.values()],
  };
}
