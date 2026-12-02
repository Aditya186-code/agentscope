import { describe, expect, it } from "vitest";
import { DatasetItemInput, ExperimentUpload, ScorerConfig } from "./eval.ts";

describe("eval schemas", () => {
  it("accepts an upload and fills defaults", () => {
    const u = ExperimentUpload.parse({
      id: crypto.randomUUID(),
      name: "prompt v2",
      results: [{ itemId: "i1", input: { q: 1 }, output: "x", scores: { exact: { score: 1 } } }],
    });
    expect(u.scorers).toEqual([]);
    expect(u.metadata).toEqual({});
  });
  it("rejects scores outside [0, 1], empty results, bad regex flags", () => {
    const base = { id: crypto.randomUUID(), name: "x" };
    expect(
      ExperimentUpload.safeParse({ ...base, results: [{ input: 1, scores: { a: { score: 2 } } }] })
        .success,
    ).toBe(false);
    expect(ExperimentUpload.safeParse({ ...base, results: [] }).success).toBe(false);
    expect(ScorerConfig.safeParse({ type: "regex", pattern: "a", flags: "g" }).success).toBe(false);
  });
  it("dataset items need an input", () => {
    expect(DatasetItemInput.safeParse({ expected: 1 }).success).toBe(false);
    expect(DatasetItemInput.safeParse({ input: null }).success).toBe(true);
  });
});
