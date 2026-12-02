import type { SpanRow } from "@agentscope/db";
import type { IngestEvent } from "@agentscope/schema";
import { describe, expect, it } from "vitest";
import { runReplayJob } from "./replay.ts";

const row = (o: Partial<SpanRow> & { id: string }): SpanRow =>
  ({
    projectId: "p",
    traceId: "t",
    parentId: "root",
    name: null,
    type: "custom",
    status: "ok",
    errorMessage: null,
    startTime: new Date(1000),
    endTime: new Date(2000),
    input: null,
    output: null,
    model: null,
    provider: null,
    promptTokens: null,
    completionTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    costUsd: null,
    sessionId: null,
    userId: null,
    tags: null,
    attributes: null,
    createdAt: new Date(),
    ...o,
  }) as SpanRow;

const trace: SpanRow[] = [
  row({ id: "root", parentId: null, name: "support-agent", type: "agent", startTime: new Date(0) }),
  row({
    id: "llm1",
    type: "llm",
    input: {
      model: "m",
      system: "old",
      max_tokens: 100,
      messages: [{ role: "user", content: "refund 4471?" }],
    },
  }),
  row({
    id: "tool1",
    type: "tool",
    name: "lookup_order",
    input: { orderId: "4471" },
    output: { status: "delivered" },
    startTime: new Date(1500),
  }),
];

function setup(model: Parameters<typeof runReplayJob>[1]["modelFor"]) {
  const written: IngestEvent[] = [];
  const deps = {
    store: {
      getTrace: async () => trace,
      writeEvents: async (_p: string, events: IngestEvent[]) => {
        written.push(...events);
        return events.length;
      },
    },
    modelFor: model,
  };
  const job = {
    projectId: "p",
    traceId: "t",
    spanId: "llm1",
    edits: { system: "new" },
    replayTraceId: "r1",
  };
  return { deps, job, written };
}

describe("runReplayJob", () => {
  it("records the replay as a new trace, reusing recorded tool results", async () => {
    const calls: unknown[] = [];
    const replies = [
      {
        content: [{ type: "tool_use", id: "a", name: "lookup_order", input: { orderId: "4471" } }],
        stop_reason: "tool_use",
        usage: { input_tokens: 10, output_tokens: 5 },
      },
      {
        content: [{ type: "text", text: "Approved." }],
        stop_reason: "end_turn",
        usage: { input_tokens: 20, output_tokens: 5 },
      },
    ];
    const { deps, job, written } = setup(async () => async (req) => {
      calls.push(req);
      return replies.shift() as never;
    });
    const out = await runReplayJob(job, deps);
    expect(out).toEqual({ status: "completed", output: "Approved." });
    expect((calls[0] as { system: string }).system).toBe("new");
    const starts = written.filter((e) => e.type === "span-start").map((e) => e.span);
    expect(starts.map((s) => s.name)).toEqual([
      "replay: support-agent",
      "anthropic.messages.create",
      "lookup_order",
      "anthropic.messages.create",
    ]);
    expect(starts.every((s) => s.traceId === "r1")).toBe(true);
    expect(starts[0]).toMatchObject({
      tags: ["replay"],
      attributes: { replayOf: "t", replayFrom: "llm1" },
    });
    const toolEnd = written.find((e) => e.type === "span-end" && e.span.id === "r1-2");
    expect(toolEnd?.span).toMatchObject({ output: '{"status":"delivered"}', status: "ok" });
  });

  it("records a clear error when the project has no provider key", async () => {
    const { deps, job, written } = setup(async () => null);
    const out = await runReplayJob(job, deps);
    expect(out.status).toBe("error");
    expect(out.reason).toMatch(/Anthropic API key/);
    const end = written.find((e) => e.type === "span-end");
    expect(end?.span).toMatchObject({ status: "error", output: out });
  });

  it("refuses non-LLM steps", async () => {
    const { deps, job } = setup(async () => async () => ({ content: [], stop_reason: "end_turn" }));
    expect((await runReplayJob({ ...job, spanId: "tool1" }, deps)).reason).toMatch(
      /isn't an LLM call/,
    );
  });
});
