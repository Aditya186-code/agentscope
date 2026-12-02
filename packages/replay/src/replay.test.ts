import { describe, expect, it } from "vitest";
import {
  applyEdits,
  cannotReplay,
  type ModelResponse,
  type Request,
  recordedToolResults,
  runReplay,
  stableStringify,
} from "./index.ts";

const text = (t: string): ModelResponse => ({
  content: [{ type: "text", text: t }],
  stop_reason: "end_turn",
});
const toolUse = (id: string, name: string, input: unknown): ModelResponse => ({
  content: [{ type: "tool_use", id, name, input }],
  stop_reason: "tool_use",
  usage: { input_tokens: 100, output_tokens: 10 },
});

/** The original run: ask → lookup_order(4471) → result → answer. */
const original: Request[] = [
  { model: "m", system: "old", messages: [{ role: "user", content: "refund 4471?" }] },
  {
    model: "m",
    system: "old",
    messages: [
      { role: "user", content: "refund 4471?" },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "tu1", name: "lookup_order", input: { orderId: "4471", v: 1 } },
        ],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tu1", content: '{"status":"delivered"}' }],
      },
    ],
  },
];

describe("stableStringify", () => {
  it("ignores key order", () =>
    expect(stableStringify({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(
      stableStringify({ a: [{ c: 2, d: 1 }], b: 1 }),
    ));
});

describe("recordedToolResults", () => {
  it("pairs tool_use with tool_result from recorded requests, once per call", () => {
    const map = recordedToolResults([...original, original[1] as Request]);
    const recs = [...map.values()];
    expect(recs).toHaveLength(1);
    expect(recs[0]).toEqual([{ content: '{"status":"delivered"}', isError: false }]);
  });
  it("falls back to tool spans, including errors", () => {
    const map = recordedToolResults(
      [],
      [
        { name: "refund", input: { id: 1 }, output: { ok: true } },
        {
          name: "lookup_order",
          input: { orderId: "9" },
          output: null,
          error: "Order 9 not found\n at x",
        },
      ],
    );
    expect([...map.values()].flat()).toEqual([
      { content: '{"ok":true}', isError: false },
      { content: "Order 9 not found", isError: true },
    ]);
  });
});

describe("applyEdits / cannotReplay", () => {
  it("edits a copy", () => {
    const req = original[0] as Request;
    const out = applyEdits({ ...req, stream: true }, { system: "new", model: "m2", maxTokens: 50 });
    expect(out).toMatchObject({ system: "new", model: "m2", max_tokens: 50 });
    expect(out.stream).toBeUndefined();
    expect(req.system).toBe("old");
  });
  it("explains why a step can't be replayed", () => {
    expect(cannotReplay(original[0])).toBeNull();
    expect(cannotReplay({ _truncated: true })).toMatch(/256 KB/);
    expect(cannotReplay({ model: "m" })).toMatch(/no messages/);
    expect(cannotReplay(null)).toMatch(/no recorded request/);
  });
});

describe("runReplay", () => {
  const recorded = recordedToolResults(original);

  it("reuses recorded tool results when the call matches (args in any key order)", async () => {
    const responses = [
      toolUse("x1", "lookup_order", { v: 1, orderId: "4471" }),
      text("Refund approved."),
    ];
    const sent: Request[] = [];
    const r = await runReplay({
      request: applyEdits(original[0] as Request, { system: "new" }),
      recorded,
      callModel: async (req) => {
        sent.push(structuredClone(req));
        return responses.shift() as ModelResponse;
      },
    });
    expect(r.status).toBe("completed");
    expect(r.output).toBe("Refund approved.");
    expect(r.steps.map((s) => s.kind)).toEqual(["llm", "tool", "llm"]);
    // Second call carries the assistant tool_use + the recorded result for its id.
    const last = sent[1]?.messages?.at(-1);
    expect(last).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "x1", content: '{"status":"delivered"}' }],
    });
    expect(sent[0]?.system).toBe("new");
  });

  it("stops as diverged when the model calls something the original never did", async () => {
    const r = await runReplay({
      request: original[0] as Request,
      recorded,
      callModel: async () => toolUse("y", "issue_refund", { orderId: "4471" }),
    });
    expect(r.status).toBe("diverged");
    expect(r.reason).toMatch(/issue_refund/);
    expect(r.steps.at(-1)).toMatchObject({ kind: "tool", matched: false });
  });

  it("reports model errors and caps turns", async () => {
    const err = await runReplay({
      request: original[0] as Request,
      recorded,
      callModel: async () => {
        throw new Error("401 invalid x-api-key");
      },
    });
    expect(err).toMatchObject({ status: "error", reason: "401 invalid x-api-key" });

    const loop = await runReplay({
      request: original[0] as Request,
      recorded,
      maxTurns: 3,
      callModel: async () => toolUse("z", "lookup_order", { orderId: "4471", v: 1 }),
    });
    expect(loop.status).toBe("max_turns");
    expect(loop.steps.filter((s) => s.kind === "llm")).toHaveLength(3);
  });

  it("streams steps through onStep as they happen", async () => {
    const seen: string[] = [];
    await runReplay({
      request: original[0] as Request,
      recorded,
      callModel: async () => text("hi"),
      onStep: (s) => {
        seen.push(s.kind);
      },
    });
    expect(seen).toEqual(["llm"]);
  });
});
