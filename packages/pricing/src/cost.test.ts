import { describe, expect, it } from "vitest";
import { calculateCost, normalizeModel } from "./index.ts";

describe("normalizeModel", () => {
  it.each([
    ["claude-opus-5-5", "claude-opus-5-5"],
    ["anthropic.claude-opus-5-5", "claude-opus-5-5"],
    ["us.anthropic.claude-sonnet-5-5", "claude-sonnet-5-5"],
    ["claude-haiku-4-5-20251001", "claude-haiku-4-5"],
    ["claude-opus-4-6@20260101", "claude-opus-4-6"],
    ["Claude-Opus-5-5", "claude-opus-5-5"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeModel(input)).toBe(expected);
  });
});

describe("calculateCost", () => {
  it("prices input and output tokens", () => {
    // Opus 5.5: $4 in, $20 out per 1M
    expect(
      calculateCost("claude-opus-5-5", { promptTokens: 1_000_000, completionTokens: 1_000_000 }),
    ).toBeCloseTo(24);
    expect(
      calculateCost("claude-sonnet-5-5", { promptTokens: 1000, completionTokens: 500 }),
    ).toBeCloseTo(0.007);
  });

  it("prices cache reads and writes", () => {
    // Opus 5.5: cache read $0.20, cache write 1.25 × $4 = $5
    expect(calculateCost("claude-opus-5-5", { cacheReadTokens: 1_000_000 })).toBeCloseTo(0.2);
    expect(calculateCost("claude-opus-5-5", { cacheWriteTokens: 1_000_000 })).toBeCloseTo(5);
  });

  it("applies Haiku 5.5 long-context rates above 100K input", () => {
    expect(calculateCost("claude-haiku-5-5", { promptTokens: 100_000 })).toBeCloseTo(0.01);
    expect(
      calculateCost("claude-haiku-5-5", { promptTokens: 200_000, completionTokens: 1000 }),
    ).toBeCloseTo(0.1025);
  });

  it("works through provider-prefixed ids", () => {
    expect(calculateCost("anthropic.claude-opus-5-5", { promptTokens: 1_000_000 })).toBeCloseTo(4);
  });

  it("returns null for unknown or missing models", () => {
    expect(calculateCost("gpt-unknown", { promptTokens: 10 })).toBeNull();
    expect(calculateCost(undefined, { promptTokens: 10 })).toBeNull();
  });

  it("treats missing usage as zero", () => {
    expect(calculateCost("claude-opus-5-5", {})).toBe(0);
  });
});
