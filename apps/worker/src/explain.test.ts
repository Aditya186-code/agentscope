import type { ExplainSpan } from "@agentscope/evals";
import { describe, expect, it } from "vitest";
import { runExplainJob } from "./explain.ts";

const span: ExplainSpan = {
  id: "root",
  parentId: null,
  name: "agent",
  type: "agent",
  status: "error",
  errorMessage: "boom",
  startTime: new Date(),
  endTime: new Date(),
  input: null,
  output: null,
  model: null,
};
const job = { projectId: "p", traceId: "t", requestId: "r" };

describe("runExplainJob", () => {
  it("saves the parsed explanation with cost", async () => {
    const saved: unknown[] = [];
    await runExplainJob(job, {
      load: async () => [span],
      modelFor: async () => async () => ({
        model: "claude-opus-5-5",
        usage: { input_tokens: 1000, output_tokens: 200 },
        content: [
          {
            type: "tool_use",
            name: "report_cause",
            input: {
              summary: "s",
              culprit_span_id: "root",
              cause: "c",
              confidence: "medium",
              fix: { kind: "data", description: "d" },
            },
          },
        ],
      }),
      save: async (o) => void saved.push(o),
    });
    expect(saved[0]).toMatchObject({
      status: "done",
      model: "claude-opus-5-5",
      result: { culpritSpanId: "root" },
    });
    expect((saved[0] as { costUsd: number }).costUsd).toBeGreaterThan(0);
  });

  it("saves a helpful error without a key, and when Claude fails", async () => {
    const saved: { status: string; error?: string }[] = [];
    const save = async (o: { status: string; error?: string }) => void saved.push(o);
    await runExplainJob(job, { load: async () => [span], modelFor: async () => null, save });
    await runExplainJob(job, {
      load: async () => [span],
      modelFor: async () => async () => {
        throw new Error("overloaded");
      },
      save,
    });
    await runExplainJob(job, { load: async () => [], modelFor: async () => null, save });
    expect(saved.map((s) => s.error)).toEqual([
      expect.stringContaining("Settings → Model provider"),
      "Claude call failed: overloaded",
      "Trace not found.",
    ]);
  });
});
