import { GOOGLE_PRICES, type ModelPrice, OPENAI_PRICES, PRICES } from "./prices.ts";

export interface TokenUsage {
  /** Uncached input tokens (Anthropic's `usage.input_tokens`). */
  promptTokens?: number | null;
  completionTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
}

/**
 * Maps provider-specific ids to our canonical id:
 * "anthropic.claude-opus-5-5" (Bedrock), "us.anthropic.…", "claude-opus-4-5@20251101" (Vertex),
 * "claude-haiku-4-5-20251001" (dated snapshot) → base id.
 */
export function normalizeModel(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/\[\d+[km]\]$/, "") // Claude Code: "claude-opus-5-5[1m]"
    .replace(/^(?:anthropic|openai|google|gemini|vertex_ai|models)\//, "")
    .replace(/^models\//, "")
    .replace(/^(?:[a-z]{2,6}\.)?anthropic\./, "")
    .replace(/-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/@\d{8}$/, "")
    .replace(/-\d{8}$/, "")
    .replace(/-(?:v\d+(?::\d+)?)$/, "");
}

/** Custom prices (per project) win over the built-in table; matched exactly, then normalized. */
export function getPrice(
  model: string,
  custom?: Record<string, ModelPrice>,
): ModelPrice | undefined {
  const id = normalizeModel(model);
  return (
    custom?.[model.trim().toLowerCase()] ??
    custom?.[id] ??
    PRICES[id] ??
    OPENAI_PRICES[id] ??
    GOOGLE_PRICES[id]
  );
}

/** Cost in USD, or null when the model is unknown (we never guess a price). */
export function calculateCost(
  model: string | null | undefined,
  usage: TokenUsage,
  custom?: Record<string, ModelPrice>,
): number | null {
  if (!model) return null;
  const price = getPrice(model, custom);
  if (!price) return null;

  const prompt = usage.promptTokens ?? 0;
  const completion = usage.completionTokens ?? 0;
  const cacheRead = usage.cacheReadTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;

  const totalInput = prompt + cacheRead + cacheWrite;
  const long = price.longContext && totalInput > price.longContext.aboveInputTokens;
  const inputRate = long ? (price.longContext?.input ?? price.input) : price.input;
  const outputRate = long ? (price.longContext?.output ?? price.output) : price.output;
  const scale = inputRate / price.input; // cache rates scale with the input tier

  const usd =
    prompt * inputRate +
    completion * outputRate +
    cacheRead * price.cacheRead * scale +
    cacheWrite * price.cacheWrite * scale;
  return usd / 1_000_000;
}
