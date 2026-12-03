import type { ToolCall } from "@agentscope/schema";
import { describe, expect, it } from "vitest";
import { isSubset, runScorer } from "./scorers.ts";

const calls: ToolCall[] = [
  { name: "lookup_order", input: { orderId: "1234", verbose: true }, output: { total: 40 } },
  { name: "check_policy", input: '{"kind":"refund"}', output: "ok" },
  { name: "refund_order", input: { orderId: "1234", amount: 40 }, error: "limit exceeded" },
];
const run = (s: Parameters<typeof runScorer>[0], expected?: unknown, toolCalls = calls) =>
  runScorer(s, { input: "q", output: "a", expected, toolCalls });

describe("tool scorers", () => {
  it("isSubset matches objects by key and everything else by value", () => {
    expect(isSubset({ a: 1 }, { a: 1, b: 2 })).toBe(true);
    expect(isSubset({ a: { b: [1, 2] } }, { a: { b: [1, 2], c: 3 } })).toBe(true);
    expect(isSubset({ a: [1] }, { a: [1, 2] })).toBe(false);
    expect(isSubset({ a: 1 }, null)).toBe(false);
  });

  it("tool_called: by name, by argument subset (JSON-string inputs too), and never", async () => {
    expect(await run({ type: "tool_called", tool: "lookup_order" })).toEqual({ score: 1 });
    expect(
      await run({ type: "tool_called", tool: "lookup_order", args: { orderId: "1234" } }),
    ).toEqual({ score: 1 });
    expect(
      await run({ type: "tool_called", tool: "check_policy", args: { kind: "refund" } }),
    ).toEqual({ score: 1 });
    const wrongArgs = await run({
      type: "tool_called",
      tool: "lookup_order",
      args: { orderId: "9" },
    });
    expect(wrongArgs.score).toBe(0);
    expect(wrongArgs.reason).toContain("different arguments");
    const missing = await run({ type: "tool_called", tool: "escalate" });
    expect(missing.reason).toBe(
      "escalate was never called (called: lookup_order → check_policy → refund_order)",
    );
    const never = await run({ type: "tool_called", tool: "refund_order", never: true });
    expect(never).toEqual({ score: 0, reason: "Called refund_order 1× (should never)" });
    expect(await run({ type: "tool_called", tool: "escalate", never: true })).toEqual({ score: 1 });
  });

  it("tool_sequence: in order with gaps, exact, and from expected.tools", async () => {
    expect(await run({ type: "tool_sequence", tools: ["lookup_order", "refund_order"] })).toEqual({
      score: 1,
    });
    const wrongOrder = await run({
      type: "tool_sequence",
      tools: ["refund_order", "lookup_order"],
    });
    expect(wrongOrder.score).toBe(0.5);
    const exact = await run({
      type: "tool_sequence",
      tools: ["lookup_order", "refund_order"],
      exact: true,
    });
    expect(exact.score).toBeCloseTo(1 / 3);
    expect(
      await run({ type: "tool_sequence" }, { tools: ["lookup_order", "check_policy"] }),
    ).toEqual({ score: 1 });
    expect((await run({ type: "tool_sequence" }, "no tools")).reason).toContain("expected.tools");
  });

  it("tool_success: share of calls that didn't fail", async () => {
    const r = await run({ type: "tool_success" });
    expect(r.score).toBeCloseTo(2 / 3);
    expect(r.reason).toBe("refund_order failed: limit exceeded");
    expect(await run({ type: "tool_success" }, undefined, [])).toEqual({ score: 1 });
  });

  it("explains when no tool calls were recorded", async () => {
    const r = await runScorer({ type: "tool_success" }, { input: 1, output: 2 });
    expect(r.score).toBe(0);
    expect(r.reason).toContain("agentscope eval run");
  });
});
