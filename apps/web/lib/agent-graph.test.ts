import { describe, expect, it } from "vitest";
import { buildAgentGraph, type GraphSpan } from "./agent-graph";

let t = 0;
const sp = (
  id: string,
  parentId: string | null,
  type: string,
  name: string,
  o: Partial<GraphSpan> = {},
): GraphSpan => {
  t += 10;
  return { id, parentId, type, name, status: "ok", start: t, end: t + 5, costUsd: null, ...o };
};

describe("buildAgentGraph", () => {
  it("groups spans under their nearest agent and links delegations", () => {
    t = 0;
    const g = buildAgentGraph([
      sp("r", null, "agent", "planner"),
      sp("r1", "r", "llm", "claude", { costUsd: 0.01 }),
      sp("a", "r", "agent", "researcher"),
      sp("a1", "a", "llm", "claude", { costUsd: 0.02 }),
      sp("a2", "a", "tool", "web_search"),
      sp("a3", "a", "tool", "web_search", { status: "error" }),
      sp("b", "r", "custom", "step"), // not an agent: belongs to planner
      sp("b1", "b", "agent", "researcher"), // researcher again, called via a step
      sp("b2", "b1", "llm", "claude", { costUsd: 0.02 }),
      sp("c", "a", "agent", "writer"),
      sp("c1", "c", "tool", "save_doc"),
    ]);
    expect(g.nodes.map((n) => [n.name, n.level, n.runs, n.llmCalls])).toEqual([
      ["planner", 0, 1, 1],
      ["researcher", 1, 2, 2],
      ["writer", 2, 1, 0],
    ]);
    const researcher = g.nodes[1];
    expect(researcher?.tools).toEqual([{ name: "web_search", calls: 2 }]);
    expect(researcher?.errors).toBe(1);
    expect(researcher?.costUsd).toBeCloseTo(0.04);
    expect(researcher?.firstSpanId).toBe("a");
    expect(g.edges).toEqual([
      { from: "planner", to: "researcher", calls: 2 },
      { from: "researcher", to: "writer", calls: 1 },
    ]);
  });

  it("treats a non-agent root as the top agent and survives cycles / missing parents", () => {
    t = 0;
    const g = buildAgentGraph([
      sp("x", null, "custom", "handler"),
      sp("x1", "x", "agent", "triage"),
      sp("x2", "x1", "agent", "triage"), // self-delegation
      sp("o", "missing-parent", "llm", "orphan-llm"),
      { ...sp("loop1", "loop2", "custom", "l1") },
      { ...sp("loop2", "loop1", "custom", "l2") },
    ]);
    const names = g.nodes.map((n) => n.name);
    expect(names).toContain("handler");
    expect(names).toContain("triage");
    expect(g.edges).toContainEqual({ from: "handler", to: "triage", calls: 1 });
    expect(g.edges).toContainEqual({ from: "triage", to: "triage", calls: 1 });
    expect(g.nodes.find((n) => n.name === "triage")?.level).toBe(1);
  });

  it("is fast on a 10k-span trace", () => {
    t = 0;
    const spans: GraphSpan[] = [sp("root", null, "agent", "boss")];
    for (let i = 0; i < 100; i++) {
      spans.push(sp(`ag${i}`, "root", "agent", `worker-${i % 5}`));
      for (let j = 0; j < 99; j++)
        spans.push(sp(`s${i}-${j}`, `ag${i}`, j % 2 ? "llm" : "tool", "x"));
    }
    const started = performance.now();
    const g = buildAgentGraph(spans);
    expect(performance.now() - started).toBeLessThan(100);
    expect(g.nodes).toHaveLength(6);
    expect(g.edges.find((e) => e.to === "worker-0")?.calls).toBe(20);
  });
});
