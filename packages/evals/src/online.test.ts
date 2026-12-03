import { describe, expect, it, vi } from "vitest";
import { type OnlineRule, ruleMatches, sampleKey, scoreRun } from "./online.ts";

const rule: OnlineRule = {
  id: "r1",
  agent: "support",
  sampleRate: 0.25,
  rubric: "Answers the question politely",
  model: "claude-haiku-5-5",
  escalate: true,
  monthlyBudgetUsd: 5,
};
const run = { traceId: "t1", name: "support", status: "ok" as const, input: "hi", output: "hello" };
const o = (replies: string[], budgetLeftUsd = 1) => {
  const judge = vi.fn(async ({ model }: { model: string }) => ({
    text: replies.shift() ?? "",
    costUsd: model.includes("haiku") ? 0.001 : 0.02,
  }));
  return { judge, budgetLeftUsd, escalateModel: "claude-opus-5-5" };
};

describe("sampling", () => {
  it("is deterministic and close to the rate", () => {
    expect(sampleKey("abc")).toBe(sampleKey("abc"));
    let hit = 0;
    for (let i = 0; i < 4000; i++) if (ruleMatches(rule, { ...run, traceId: `t${i}` })) hit++;
    expect(hit / 4000).toBeGreaterThan(0.22);
    expect(hit / 4000).toBeLessThan(0.28);
    expect(ruleMatches({ ...rule, sampleRate: 1 }, { ...run, name: "other" })).toBe(false);
    expect(ruleMatches({ ...rule, agent: null, sampleRate: 1 }, { ...run, name: "other" })).toBe(
      true,
    );
  });
});

describe("scoreRun cascade", () => {
  it("scores failed or empty runs without an LLM", async () => {
    const x = o([]);
    expect(await scoreRun(rule, { ...run, status: "error" }, x)).toMatchObject({
      score: 0,
      judgedBy: "rule",
      costUsd: 0,
    });
    expect(await scoreRun(rule, { ...run, output: " " }, x)).toMatchObject({
      score: 0,
      judgedBy: "rule",
    });
    expect(x.judge).not.toHaveBeenCalled();
  });

  it("uses the cheap judge when it is sure", async () => {
    const x = o(['{"score": 5, "reasoning": "good"}']);
    expect(await scoreRun(rule, run, x)).toEqual({
      score: 1,
      reason: "good",
      judgedBy: "claude-haiku-5-5",
      costUsd: 0.001,
    });
    expect(x.judge).toHaveBeenCalledTimes(1);
  });

  it("escalates a 3/5 to the large judge and adds both costs", async () => {
    const x = o(['{"score": 3, "reasoning": "meh"}', '{"score": 2, "reasoning": "rude"}']);
    const r = await scoreRun(rule, run, x);
    expect(r).toMatchObject({ score: 0.25, reason: "rude", judgedBy: "claude-opus-5-5" });
    expect(r?.costUsd).toBeCloseTo(0.021);
    const y = o(['{"score": 3}']);
    expect(await scoreRun({ ...rule, escalate: false }, run, y)).toMatchObject({ score: 0.5 });
    expect(y.judge).toHaveBeenCalledTimes(1);
  });

  it("skips (null) when the monthly budget is spent", async () => {
    const x = o(['{"score": 5}'], 0);
    expect(await scoreRun(rule, run, x)).toBeNull();
    expect(x.judge).not.toHaveBeenCalled();
  });
});
