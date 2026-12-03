import type { DetectSpan } from "@agentscope/db";
import type { OnlineRule } from "@agentscope/evals";
import { describe, expect, it, vi } from "vitest";
import { type OnlineDeps, scoreFinishedRun } from "./online.ts";

const rule = (o: Partial<OnlineRule> = {}): OnlineRule => ({
  id: "r1",
  agent: null,
  sampleRate: 1,
  rubric: "polite",
  model: "claude-haiku-5-5",
  escalate: false,
  monthlyBudgetUsd: 1,
  ...o,
});
const root = (o: Partial<DetectSpan> = {}): DetectSpan => ({
  id: "s",
  parentId: null,
  name: "support",
  type: "agent",
  status: "ok",
  errorMessage: null,
  startTime: new Date(),
  endTime: new Date(),
  input: "hi",
  output: "hello",
  costUsd: null,
  ...o,
});
const deps = (o: Partial<OnlineDeps> = {}) => {
  const save = vi.fn(async () => {});
  const call = vi.fn(async () => ({ text: '{"score":4}', costUsd: 0.001 }));
  const d: OnlineDeps = {
    rules: async () => [rule()],
    already: async () => false,
    spend: async () => 0,
    judge: async () => call,
    save,
    escalateModel: "claude-opus-5-5",
    ...o,
  };
  return { d, save, call };
};

describe("scoreFinishedRun", () => {
  it("judges matching rules and saves the result", async () => {
    const { d, save } = deps();
    expect(await scoreFinishedRun("p", "t", root(), d)).toBe(1);
    expect(save).toHaveBeenCalledWith(
      "p",
      expect.objectContaining({ ruleId: "r1", traceId: "t", score: 0.75, costUsd: 0.001 }),
    );
  });

  it("skips scored runs, other agents, and spent budgets", async () => {
    expect(await scoreFinishedRun("p", "t", root(), deps({ already: async () => true }).d)).toBe(0);
    expect(
      await scoreFinishedRun(
        "p",
        "t",
        root(),
        deps({ rules: async () => [rule({ agent: "x" })] }).d,
      ),
    ).toBe(0);
    const { d, call } = deps({ spend: async () => 1 });
    expect(await scoreFinishedRun("p", "t", root(), d)).toBe(0);
    expect(call).not.toHaveBeenCalled();
  });

  it("without a key still records failed runs (free) but skips judging", async () => {
    expect(await scoreFinishedRun("p", "t", root(), deps({ judge: async () => null }).d)).toBe(0);
    const { d, save } = deps({ judge: async () => null });
    expect(await scoreFinishedRun("p", "t", root({ status: "error" }), d)).toBe(1);
    expect(save).toHaveBeenCalledWith("p", expect.objectContaining({ score: 0, judgedBy: "rule" }));
  });

  it("never throws", async () => {
    const { d } = deps({
      rules: async () => {
        throw new Error("db down");
      },
    });
    expect(await scoreFinishedRun("p", "t", root(), d)).toBe(0);
  });
});
