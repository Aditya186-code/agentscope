import type { ExperimentResult } from "@agentscope/schema";
import { describe, expect, it } from "vitest";
import {
  checkFailOn,
  compareExperiments,
  markdownSummary,
  parseFailOn,
  summarize,
} from "./index.ts";

const r = (id: string, s: number, cost = 0.01): ExperimentResult => ({
  itemId: id,
  input: `q ${id}`,
  output: `a ${id}`,
  scores: { accuracy: { score: s } },
  costUsd: cost,
  latencyMs: 100,
});

describe("parseFailOn", () => {
  it("parses absolute, delta, percent and scorer rules", () => {
    expect(
      parseFailOn("score<-0.05, cost>+20%, score:accuracy<0.8, errors>0").map((x) => [
        x.metric,
        x.scorer,
        x.op,
        x.value,
        x.mode,
      ]),
    ).toEqual([
      ["score", undefined, "<", -0.05, "delta"],
      ["cost", undefined, ">", 20, "percent"],
      ["score", "accuracy", "<", 0.8, "absolute"],
      ["errors", undefined, ">", 0, "absolute"],
    ]);
    expect(parseFailOn(undefined)).toEqual([]);
  });
  it("rejects nonsense with a helpful message", () => {
    expect(() => parseFailOn("speed<1")).toThrow(/Bad --fail-on rule "speed<1"/);
    expect(() => parseFailOn("regressions>10%")).toThrow(/count/);
  });
});

describe("checkFailOn", () => {
  const baseline = [r("1", 1), r("2", 1), r("3", 1), r("4", 0)];
  const worse = [r("1", 1, 0.02), r("2", 0, 0.02), r("3", 1, 0.02), r("4", 0, 0.02)];
  const c = compareExperiments(baseline, worse);
  const s = summarize(worse);

  it("fails on score drop, cost growth and regressions vs the baseline", () => {
    const checks = checkFailOn(parseFailOn("score<-0.05,cost>+20%,regressions>0,score<0.5"), s, c);
    expect(checks.map((x) => [x.rule.raw, x.failed, Number(x.actual?.toFixed(2))])).toEqual([
      ["score<-0.05", true, -0.25],
      ["cost>+20%", true, 100],
      ["regressions>0", true, 1],
      ["score<0.5", false, 0.5],
    ]);
  });
  it("skips baseline rules when there is no baseline, still checks absolute ones", () => {
    const checks = checkFailOn(parseFailOn("score<-0.05,score:accuracy<0.6,score:nope<1"), s, null);
    expect(checks.map((x) => [x.failed, x.skipped])).toEqual([
      [false, "no baseline"],
      [true, undefined],
      [false, 'no scorer "nope"'],
    ]);
  });
  it("renders a PR comment with the verdict, table, regressions and rules", () => {
    const md = markdownSummary({
      name: "pr-42",
      dataset: "refunds",
      summary: s,
      baseline: { name: "main", comparison: c },
      checks: checkFailOn(parseFailOn("score<-0.05"), s, c),
    });
    expect(md).toContain("<!-- agentscope-eval -->");
    expect(md).toContain("❌ AgentScope eval failed: 1 rule broken");
    expect(md).toContain("| **overall** | 75% | **50%** | −25 |");
    expect(md).toContain("1 regressed");
    expect(md).toContain("| q 2 |");
    expect(md).toContain("| `score<-0.05` | -0.250 | ❌ |");
  });
});
