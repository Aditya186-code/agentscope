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

/** OpenAI caches automatically: cache reads are discounted, there is no cache-write surcharge. */
const oa = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite: input,
});

/**
 * OpenAI standard-tier prices for long-stable models (USD per 1M, published 2025-08).
 * Newer models or negotiated rates: add a custom price per project (Settings → Model prices).
 */
export const OPENAI_PRICES: Record<string, ModelPrice> = {
  "gpt-5": oa(1.25, 10, 0.125),
  "gpt-5-mini": oa(0.25, 2, 0.025),
  "gpt-5-nano": oa(0.05, 0.4, 0.005),
  "gpt-4.1": oa(2, 8, 0.5),
  "gpt-4.1-mini": oa(0.4, 1.6, 0.1),
  "gpt-4.1-nano": oa(0.1, 0.4, 0.025),
  "gpt-4o": oa(2.5, 10, 1.25),
  "gpt-4o-mini": oa(0.15, 0.6, 0.075),
  o3: oa(2, 8, 0.5),
  "o4-mini": oa(1.1, 4.4, 0.275),
};

/**
 * Google Gemini API standard-tier prices (USD per 1M, text input; ai.google.dev/gemini-api/docs/pricing,
 * checked 2026-12-03). Implicit caching: cached tokens are discounted, no write surcharge.
 * Others (Flash-Lite, Gemini 3, audio input): add a custom price per project.
 */
export const GOOGLE_PRICES: Record<string, ModelPrice> = {
  "gemini-2.5-pro": {
    input: 1.25,
    output: 10,
    cacheRead: 0.125,
    cacheWrite: 1.25,
    longContext: { aboveInputTokens: 200_000, input: 2.5, output: 15 },
  },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0.3 },
};
