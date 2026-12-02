import { describe, expect, it } from "vitest";
import { type CompareSpan, compareTraces, responseText } from "./compare";

const t = (s: number) => new Date(1_700_000_000_000 + s * 1000);
function span(o: Partial<CompareSpan> & { id: string }): CompareSpan {
  return {
    parentId: "root",
    name: null,
    type: "llm",
    status: "ok",
    startTime: t(0),
    endTime: t(1),
    model: null,
    promptTokens: null,
    completionTokens: null,
    costUsd: null,
    input: null,
    output: null,
    attributes: null,
    ...o,
  };
}

const original = [
  span({
    id: "root",
    parentId: null,
    type: "agent",
    startTime: t(0),
    endTime: t(9),
    output: "Refunded.",
  }),
  span({
    id: "l1",
    startTime: t(1),
    promptTokens: 10,
    completionTokens: 5,
    costUsd: "0.01",
    output: { content: [{ type: "tool_use", name: "lookup", input: { id: 1 } }] },
  }),
  span({
    id: "t1",
    type: "tool",
    name: "lookup",
    startTime: t(2),
    endTime: t(3),
    output: { status: "shipped" },
  }),
  span({
    id: "l2",
    startTime: t(4),
    endTime: t(6),
    promptTokens: 20,
    completionTokens: 10,
    costUsd: "0.02",
    output: { content: [{ type: "text", text: "Refunded." }] },
  }),
];

describe("compareTraces", () => {
  it("aligns the original from the replayed step and reads the outcome", () => {
    const replay = [
      span({
        id: "r",
        parentId: null,
        type: "agent",
        startTime: t(20),
        endTime: t(25),
        attributes: { replayOf: "orig", replayFrom: "l2" },
        output: { status: "completed", output: "No refund: order shipped." },
      }),
      span({
        id: "r1",
        parentId: "r",
        startTime: t(21),
        endTime: t(22),
        promptTokens: 30,
        completionTokens: 2,
        costUsd: 0.03,
        output: { content: [{ type: "text", text: "No refund: order shipped." }] },
      }),
    ];
    const c = compareTraces(original, replay);
    expect(c.sharedSteps).toBe(2);
    expect(c.original.steps.map((s) => s.id)).toEqual(["l2"]);
    expect(c.original.tokens).toBe(30);
    expect(c.original.final).toBe("Refunded.");
    expect(c.replay.steps[0]?.text).toBe("No refund: order shipped.");
    expect(c.replay.costUsd).toBeCloseTo(0.03);
    expect(c.status).toBe("completed");
    expect(c.replay.final).toBe("No refund: order shipped.");
  });

  it("is running while the replay root has no end", () => {
    const c = compareTraces(original, [
      span({
        id: "r",
        parentId: null,
        type: "agent",
        endTime: null,
        attributes: { replayFrom: "l1" },
      }),
    ]);
    expect(c.status).toBe("running");
    expect(c.sharedSteps).toBe(0);
    expect(c.original.steps).toHaveLength(3);
    expect(c.replay.steps).toEqual([]);
  });
});

describe("responseText", () => {
  it("joins text and tool calls", () =>
    expect(
      responseText({
        content: [
          { type: "text", text: "Checking." },
          { type: "tool_use", name: "lookup", input: { id: 7 } },
        ],
      }),
    ).toBe('Checking.\n→ lookup({"id":7})'));
});
