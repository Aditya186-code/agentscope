import { describe, expect, it } from "vitest";
import { calculateCost, normalizeModel } from "./index.ts";

describe("normalizeModel", () => {
  it.each([
    ["claude-opus-5-5", "claude-opus-5-5"],
    ["anthropic.claude-opus-5-5", "claude-opus-5-5"],
    ["us.anthropic.claude-sonnet-5-5", "claude-sonnet-5-5"],
    ["claude-haiku-4-5-20251001", "claude-haiku-4-5"],
    ["claude-opus-4-6@20260101", "claude-opus-4-6"],
    ["claude-opus-5-5[1m]", "claude-opus-5-5"],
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

describe("other providers and custom prices", () => {
  it("prices OpenAI models, incl. dated snapshots and router prefixes", () => {
    expect(calculateCost("gpt-5-2025-08-07", { promptTokens: 1_000_000 })).toBeCloseTo(1.25);
    expect(calculateCost("openai/gpt-4o-mini", { completionTokens: 1_000_000 })).toBeCloseTo(0.6);
    expect(calculateCost("gpt-4.1", { cacheReadTokens: 1_000_000 })).toBeCloseTo(0.5);
    expect(calculateCost("gemini-9-ultra", { promptTokens: 1000 })).toBeNull();
  });
  it("prices Gemini 2.5 Pro / Flash, incl. router prefixes and the >200k tier", () => {
    expect(calculateCost("gemini-2.5-flash", { promptTokens: 1_000_000 })).toBeCloseTo(0.3);
    expect(calculateCost("google/gemini-2.5-pro", { completionTokens: 1_000_000 })).toBeCloseTo(10);
    expect(calculateCost("models/gemini-2.5-pro", { cacheReadTokens: 100_000 })).toBeCloseTo(
      0.0125,
    );
    // cache reads follow the tier too: $0.25 / 1M above 200k (Google's long-context cache rate)
    expect(calculateCost("gemini-2.5-pro", { cacheReadTokens: 1_000_000 })).toBeCloseTo(0.25);
    // above 200k input tokens the whole request is billed at the long-context rate
    expect(calculateCost("gemini-2.5-pro", { promptTokens: 300_000 })).toBeCloseTo(0.75);
  });
  it("custom prices win and cover unknown models", () => {
    const custom = {
      "gemini-9-ultra": { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2 },
      "claude-opus-5-5": { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
    };
    expect(
      calculateCost(
        "gemini-9-ultra",
        { promptTokens: 1_000_000, completionTokens: 1_000_000 },
        custom,
      ),
    ).toBeCloseTo(14);
    expect(calculateCost("claude-opus-5-5", { promptTokens: 1_000_000 }, custom)).toBeCloseTo(1);
  });
});
