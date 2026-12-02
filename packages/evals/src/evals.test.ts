import type { ExperimentResult, ScorerConfig } from "@agentscope/schema";
import { describe, expect, it } from "vitest";
import {
  compareExperiments,
  parseJudgeReply,
  runExperiment,
  runScorer,
  summarize,
  validateJsonSchema,
} from "./index.ts";

const score = async (s: ScorerConfig, output: unknown, expected?: unknown) =>
  (await runScorer(s, { input: "q", output, expected })).score;

describe("scorers", () => {
  it("exact: trimmed strings, key order doesn't matter for objects", async () => {
    expect(await score({ type: "exact" }, " yes ", "yes")).toBe(1);
    expect(await score({ type: "exact" }, { a: 1, b: 2 }, { b: 2, a: 1 })).toBe(1);
    expect(await score({ type: "exact" }, "no", "yes")).toBe(0);
  });
  it("contains: value or expected, optional ignoreCase", async () => {
    expect(await score({ type: "contains" }, "Refund issued", "Refund")).toBe(1);
    expect(await score({ type: "contains", value: "refund" }, "Refund issued")).toBe(0);
    expect(await score({ type: "contains", value: "refund", ignoreCase: true }, "Refund")).toBe(1);
  });
  it("regex and numeric", async () => {
    expect(await score({ type: "regex", pattern: "^order \\d+$", flags: "i" }, "Order 42")).toBe(1);
    expect(await score({ type: "numeric", min: 1, max: 5 }, "3")).toBe(1);
    expect(await score({ type: "numeric", min: 1, max: 5 }, 9)).toBe(0);
    expect(await score({ type: "numeric" }, "abc")).toBe(0);
  });
  it("json_schema parses JSON strings and reports the first problem", async () => {
    const schema = {
      type: "object",
      required: ["status"],
      properties: {
        status: { enum: ["refunded", "denied"] },
        amount: { type: "number", minimum: 0 },
      },
      additionalProperties: false,
    };
    expect(await score({ type: "json_schema", schema }, '{"status":"refunded","amount":5}')).toBe(
      1,
    );
    expect(validateJsonSchema({ amount: 5 }, schema)).toBe('$: missing "status"');
    expect(validateJsonSchema({ status: "x" }, schema)).toMatch(/\$\.status: not one of/);
    expect(validateJsonSchema({ status: "denied", extra: 1 }, schema)).toBe(
      '$: unexpected "extra"',
    );
    expect(validateJsonSchema([1, "a"], { type: "array", items: { type: "integer" } })).toBe(
      "$[1]: expected integer, got string",
    );
  });
  it("llm_judge maps 1–5 to 0–1 and survives bad replies", async () => {
    const judge = async () => 'Sure. {"score": 4, "reasoning": "Mostly right."}';
    expect(
      await runScorer({ type: "llm_judge", rubric: "polite" }, { input: 1, output: 2 }, judge),
    ).toEqual({ score: 0.75, reason: "Mostly right." });
    expect(parseJudgeReply("no idea").score).toBe(0);
    expect(
      (await runScorer({ type: "llm_judge", rubric: "r" }, { input: 1, output: 2 })).reason,
    ).toMatch(/No judge/);
  });
  it("a scorer that throws scores 0 instead of failing the run", async () => {
    const r = await runScorer({ type: "regex", pattern: "(" }, { input: 1, output: "x" });
    expect(r.score).toBe(0);
    expect(r.reason).toMatch(/Scorer failed/);
  });
});

describe("runExperiment", () => {
  it("runs with bounded concurrency, records errors and keeps item order", async () => {
    let active = 0;
    let peak = 0;
    const items = [1, 2, 3, 4, 5].map((n) => ({ id: `i${n}`, input: n, expected: n * 2 }));
    const results = await runExperiment({
      items,
      concurrency: 2,
      scorers: [{ type: "exact" }],
      task: async (input) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        if (input === 3) throw new Error("boom");
        return input === 4 ? 0 : (input as number) * 2;
      },
    });
    expect(peak).toBe(2);
    expect(results.map((r) => r.itemId)).toEqual(["i1", "i2", "i3", "i4", "i5"]);
    expect(results[2]).toMatchObject({ error: "boom", scores: { exact: { score: 0 } } });
    expect(summarize(results)).toMatchObject({ items: 5, errors: 1, scores: { exact: 0.6 } });
  });
});

describe("compareExperiments", () => {
  const r = (
    itemId: string,
    s: number,
    extra: Partial<ExperimentResult> = {},
  ): ExperimentResult => ({
    itemId,
    input: itemId,
    scores: { exact: { score: s } },
    ...extra,
  });
  it("matches items, finds regressions first, counts changes", () => {
    const c = compareExperiments(
      [r("a", 1), r("b", 0), r("c", 1), r("gone", 1)],
      [r("a", 0), r("b", 1), r("c", 1), r("new", 1)],
    );
    expect(c.items.map((i) => [i.key, i.change])).toEqual([
      ["id:a", "regressed"],
      ["id:b", "improved"],
      ["id:new", "added"],
      ["id:gone", "removed"],
      ["id:c", "same"],
    ]);
    expect(c.counts).toEqual({ regressed: 1, improved: 1, same: 1, added: 1, removed: 1 });
    expect(c.scorers).toEqual([{ name: "exact", a: 0.75, b: 0.75, delta: 0 }]);
  });
  it("compares only scorers both runs have", () => {
    const c = compareExperiments(
      [{ itemId: "a", input: 1, scores: { exact: { score: 1 } } }],
      [{ itemId: "a", input: 1, scores: { exact: { score: 1 }, judge: { score: 0 } } }],
    );
    expect(c.a.overall).toBe(1);
    expect(c.b.overall).toBe(1);
    expect(c.items[0]?.change).toBe("same");
  });

  it("falls back to matching by input when there's no item id", () => {
    const c = compareExperiments(
      [{ input: { q: 1, x: 2 }, scores: {} }],
      [{ input: { x: 2, q: 1 }, scores: {} }],
    );
    expect(c.items).toHaveLength(1);
  });
});
