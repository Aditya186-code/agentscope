import { describe, expect, it } from "vitest";
import { applyQuery, parseQuery, toQuery } from "./query";

describe("parseQuery", () => {
  it("splits keys from free text", () => {
    expect(
      parseQuery('status:error model:claude-opus-5-5 cost>0.05 dur>=2s refund "not found"'),
    ).toEqual({
      status: "error",
      model: "claude-opus-5-5",
      cost: "0.05",
      dur: "2",
      q: 'refund "not found"',
    });
  });

  it("keeps input:/output: in the search text", () => {
    expect(parseQuery('output:"not found" user:u_1')).toEqual({
      q: 'output:"not found"',
      user: "u_1",
    });
  });

  it("supports aliases and quoted values", () => {
    expect(parseQuery('agent:"store assistant" is:failed last:24h')).toEqual({
      name: "store assistant",
      status: "error",
      range: "24h",
    });
  });

  it("turns skill:/mcp:/subagent:/tool: into a component filter", () => {
    expect(parseQuery("skill:pdf")).toEqual({ component: "skill:pdf" });
    expect(parseQuery('mcp:github status:error subagent:"code reviewer"')).toEqual({
      component: "agent:code reviewer",
      status: "error",
    });
    expect(parseQuery("uses:tool:Bash")).toEqual({ component: "tool:Bash" });
    expect(parseQuery("component:nope:x tool:")).toEqual({});
    expect(toQuery({ component: "agent:code reviewer" })).toBe('subagent:"code reviewer"');
    expect(parseQuery(toQuery({ component: "mcp:my_db" }))).toEqual({ component: "mcp:my_db" });
  });

  it("drops half-typed or invalid keys instead of searching for them", () => {
    expect(parseQuery("status:err model: cost>abc range:2y")).toEqual({});
    expect(parseQuery("name>x")).toEqual({});
  });

  it("round-trips through toQuery", () => {
    const f = {
      status: "ok" as const,
      name: "store assistant",
      tag: "beta",
      cost: "0.1",
      dur: "5",
      q: "refund",
    };
    expect(toQuery(f)).toBe('status:ok name:"store assistant" tag:beta cost>0.1 dur>5 refund');
    expect(parseQuery(toQuery(f))).toEqual(f);
  });
});

describe("applyQuery", () => {
  it("replaces bar keys and keeps the chart window", () => {
    expect(applyQuery({ status: "error", from: "1", to: "2" }, "model:m")).toEqual({
      model: "m",
      from: "1",
      to: "2",
    });
  });

  it("a typed range replaces the window", () => {
    expect(applyQuery({ from: "1", to: "2" }, "range:1h")).toEqual({ range: "1h" });
  });
});
