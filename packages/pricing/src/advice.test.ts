import { describe, expect, it } from "vitest";
import { costAdvice, type UsageRow } from "./advice.ts";
import { calculateCost } from "./cost.ts";

const row = (o: Partial<UsageRow>): UsageRow => {
  const r = {
    model: "claude-opus-5-5",
    promptVersion: "abcd1234",
    calls: 100,
    inputTokens: 100 * 5000,
    outputTokens: 100 * 200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    minPromptTokens: 4000,
    costUsd: 0,
    ...o,
  };
  r.costUsd =
    o.costUsd ??
    (calculateCost(r.model, {
      promptTokens: r.inputTokens,
      completionTokens: r.outputTokens,
      cacheReadTokens: r.cacheReadTokens,
      cacheWriteTokens: r.cacheWriteTokens,
    }) as number);
  return r;
};

describe("costAdvice", () => {
  it("suggests caching a long uncached prefix, with a monthly estimate", () => {
    const a = costAdvice([row({})], 7);
    const tip = a.tips.find((t) => t.kind === "enable_cache");
    // 100 calls × 4000 tokens × ($4 − $0.2)/1M = $1.52/week → ×30/7
    expect(tip?.monthlySavingsUsd).toBeCloseTo(1.52 * (30 / 7), 2);
    expect(tip?.title).toContain("abcd1234");
    expect(a.hitRate).toBe(0);
  });

  it("tells OpenAI users to stabilize the prefix instead (automatic caching)", () => {
    const a = costAdvice([row({ model: "gpt-4.1", calls: 1000, inputTokens: 1000 * 5000 })], 7);
    expect(a.tips.map((t) => t.kind)).toContain("stabilize_prefix");
    expect(a.tips.map((t) => t.kind)).not.toContain("enable_cache");
  });

  it("no cache tip when the cache already works; reports savings", () => {
    const a = costAdvice([row({ inputTokens: 100 * 1000, cacheReadTokens: 100 * 4000 })], 7);
    expect(a.tips.some((t) => t.kind === "enable_cache")).toBe(false);
    expect(a.hitRate).toBeCloseTo(0.8);
    expect(a.savedUsd).toBeCloseTo((400_000 * 3.8) / 1e6);
  });

  it("flags cache writes that are never read back", () => {
    const a = costAdvice(
      [
        row({
          calls: 2000,
          inputTokens: 0,
          cacheWriteTokens: 2000 * 5000,
          cacheReadTokens: 0,
          minPromptTokens: 500,
        }),
      ],
      7,
    );
    expect(a.tips.map((t) => t.kind)).toContain("unused_cache_writes");
  });

  it("suggests a smaller model for high-volume short answers only", () => {
    const short = costAdvice(
      [row({ calls: 500, inputTokens: 500 * 800, outputTokens: 500 * 100, minPromptTokens: 500 })],
      7,
    );
    const tip = short.tips.find((t) => t.kind === "smaller_model");
    expect(tip?.title).toContain("claude-sonnet-5-5");
    const long = costAdvice(
      [row({ calls: 500, inputTokens: 500 * 800, outputTokens: 500 * 2000, minPromptTokens: 500 })],
      7,
    );
    expect(long.tips.some((t) => t.kind === "smaller_model")).toBe(false);
  });

  it("skips unknown models and tiny savings", () => {
    expect(costAdvice([row({ model: "mystery-1", costUsd: 0 })], 7).tips).toEqual([]);
    expect(
      costAdvice([row({ calls: 20, inputTokens: 20 * 1100, minPromptTokens: 1100 })], 30).tips,
    ).toEqual([]);
  });
});
