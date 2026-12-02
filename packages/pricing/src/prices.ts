/**
 * USD per 1M tokens. Source: Anthropic first-party API prices (as of 2026-11-03).
 * cacheWrite is the 5-minute TTL rate (1.25x input). cacheRead is listed explicitly
 * where Anthropic publishes it, otherwise 0.1x input.
 * Update this file when prices change; tests pin a few known values.
 */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Higher rates once uncached + cached input exceeds `aboveInputTokens`. */
  longContext?: { aboveInputTokens: number; input: number; output: number };
}

export const PRICES_AS_OF = "2026-11-03";

const p = (input: number, output: number, cacheRead = input * 0.1): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
});

export const PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": p(8, 40, 0.2),
  "claude-mythos-5-2": p(8, 40, 0.2),
  "claude-fable-5-1": p(10, 50),
  "claude-mythos-5-1": p(10, 50),
  "claude-fable-5": p(10, 50),
  "claude-opus-5-5": p(4, 20, 0.2),
  "claude-opus-5": p(5, 25),
  "claude-opus-4-8": p(5, 25),
  "claude-opus-4-7": p(5, 25),
  "claude-opus-4-6": p(5, 25),
  "claude-sonnet-5-5": p(2, 10, 0.1),
  "claude-sonnet-5": p(2, 10),
  "claude-sonnet-4-6": p(3, 15),
  "claude-haiku-5-5": {
    ...p(0.1, 0.5),
    longContext: { aboveInputTokens: 100_000, input: 0.5, output: 2.5 },
  },
  "claude-haiku-4-5": p(1, 5),
};
