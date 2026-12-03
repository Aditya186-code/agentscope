import { getPrice, normalizeModel } from "./cost.ts";
import type { ModelPrice } from "./prices.ts";

/** Usage of one (model, prompt version) pair over a window. */
export interface UsageRow {
  model: string;
  promptVersion: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Smallest prompt of one call: a floor for the prefix every call shares. */
  minPromptTokens: number;
  costUsd: number;
}

export type TipKind = "enable_cache" | "stabilize_prefix" | "unused_cache_writes" | "smaller_model";

export interface Tip {
  kind: TipKind;
  model: string;
  promptVersion: string | null;
  title: string;
  detail: string;
  /** Estimated USD saved per 30 days (an upper bound for cache tips). */
  monthlySavingsUsd: number;
}

export interface ModelCacheStats {
  model: string;
  calls: number;
  costUsd: number;
  /** Cached share of all prompt tokens (0–1). */
  hitRate: number;
  /** What cache reads saved vs paying full input price. */
  savedUsd: number;
}

export interface CostAdvice {
  days: number;
  costUsd: number;
  hitRate: number;
  savedUsd: number;
  models: ModelCacheStats[];
  tips: Tip[];
}

/** Anthropic needs explicit cache_control; OpenAI caches long prefixes automatically. */
const isClaude = (m: string) => normalizeModel(m).startsWith("claude-");
const M = 1_000_000;
const MIN_CACHEABLE = 1024;
const MIN_TIP_USD = 1;

/** Cheaper Claude model to try for short-output work (test it with an eval first). */
function cheaperModel(model: string): string | null {
  const id = normalizeModel(model);
  if (/^claude-(opus|fable|mythos)-/.test(id)) return "claude-sonnet-5-5";
  if (/^claude-sonnet-/.test(id)) return "claude-haiku-5-5";
  return null;
}

const usd = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);

/**
 * "How to spend less": cache stats per model and concrete tips with a monthly $ estimate.
 * Deterministic, from token counts already recorded; nothing is sent anywhere.
 */
export function costAdvice(
  rows: UsageRow[],
  days: number,
  custom?: Record<string, ModelPrice>,
): CostAdvice {
  const month = 30 / Math.max(days, 1 / 24);
  const tips: Tip[] = [];
  const byModel = new Map<string, ModelCacheStats & { prompt: number; read: number }>();

  for (const r of rows) {
    const p = getPrice(r.model, custom);
    const prompt = r.inputTokens + r.cacheReadTokens + r.cacheWriteTokens;
    const m = byModel.get(r.model) ?? {
      model: r.model,
      calls: 0,
      costUsd: 0,
      hitRate: 0,
      savedUsd: 0,
      prompt: 0,
      read: 0,
    };
    m.calls += r.calls;
    m.costUsd += r.costUsd;
    m.prompt += prompt;
    m.read += r.cacheReadTokens;
    if (p) m.savedUsd += (r.cacheReadTokens * (p.input - p.cacheRead)) / M;
    byModel.set(r.model, m);
    if (!p || r.calls === 0) continue;

    const hit = prompt ? r.cacheReadTokens / prompt : 0;
    const where = r.promptVersion ? `prompt ${r.promptVersion} on ${r.model}` : r.model;

    // 1. A long shared prefix that's barely cached.
    if (r.calls >= 20 && r.minPromptTokens >= MIN_CACHEABLE && hit < 0.3) {
      const cacheable = r.calls * r.minPromptTokens * (1 - hit);
      const save = ((cacheable * (p.input - p.cacheRead)) / M) * month;
      if (save >= MIN_TIP_USD)
        tips.push(
          isClaude(r.model)
            ? {
                kind: "enable_cache",
                model: r.model,
                promptVersion: r.promptVersion,
                title: `Cache the prompt prefix of ${where}`,
                detail: `Every call sends at least ${r.minPromptTokens.toLocaleString("en-US")} prompt tokens, but only ${Math.round(hit * 100)}% are read from cache. Add cache_control to the system prompt/tools (or the end of the stable part) so repeat calls pay ${usd(p.cacheRead)} instead of ${usd(p.input)} per 1M tokens.`,
                monthlySavingsUsd: save,
              }
            : {
                kind: "stabilize_prefix",
                model: r.model,
                promptVersion: r.promptVersion,
                title: `Keep the start of ${where} identical`,
                detail: `The provider caches repeated prompt prefixes automatically, but only ${Math.round(hit * 100)}% of these prompt tokens hit the cache. Put static content (instructions, tools, examples) first and anything per-request (dates, ids, user data) last.`,
                monthlySavingsUsd: save,
              },
        );
    }

    // 2. Paying the cache-write surcharge without reading it back.
    if (
      r.cacheWriteTokens > 0 &&
      r.cacheReadTokens < r.cacheWriteTokens &&
      p.cacheWrite > p.input
    ) {
      const wasted = ((r.cacheWriteTokens * (p.cacheWrite - p.input)) / M) * month;
      if (wasted >= MIN_TIP_USD)
        tips.push({
          kind: "unused_cache_writes",
          model: r.model,
          promptVersion: r.promptVersion,
          title: `Cache writes on ${where} are rarely reused`,
          detail: `${r.cacheWriteTokens.toLocaleString("en-US")} tokens were written to cache but only ${r.cacheReadTokens.toLocaleString("en-US")} read back. The cache expires between calls (5-minute TTL) or the cached part changes each time. Move the cache breakpoint to the stable part, use the 1-hour TTL for infrequent traffic, or drop cache_control here.`,
          monthlySavingsUsd: wasted,
        });
    }

    // 3. A top-tier model doing short-answer work.
    const cheaper = cheaperModel(r.model);
    const cp = cheaper ? getPrice(cheaper, custom) : undefined;
    const avgOut = r.outputTokens / r.calls;
    if (cheaper && cp && r.calls >= 50 && avgOut < 400) {
      const cheapCost =
        (r.inputTokens * cp.input +
          r.outputTokens * cp.output +
          r.cacheReadTokens * cp.cacheRead +
          r.cacheWriteTokens * cp.cacheWrite) /
        M;
      const save = (r.costUsd - cheapCost) * month;
      if (save >= MIN_TIP_USD && cheapCost < r.costUsd * 0.8)
        tips.push({
          kind: "smaller_model",
          model: r.model,
          promptVersion: r.promptVersion,
          title: `Try ${cheaper} for ${where}`,
          detail: `${r.calls.toLocaleString("en-US")} calls with short answers (about ${Math.round(avgOut)} output tokens each). The same tokens on ${cheaper} would cost ${Math.round((1 - cheapCost / r.costUsd) * 100)}% less. Check quality first: replay a few runs with the new model, or run your eval dataset against it.`,
          monthlySavingsUsd: save,
        });
    }
  }

  const models = [...byModel.values()]
    .map(({ prompt, read, ...m }) => ({ ...m, hitRate: prompt ? read / prompt : 0 }))
    .sort((a, b) => b.costUsd - a.costUsd);
  const prompt = [...byModel.values()].reduce((s, m) => s + m.prompt, 0);
  const read = [...byModel.values()].reduce((s, m) => s + m.read, 0);
  return {
    days,
    costUsd: models.reduce((s, m) => s + m.costUsd, 0),
    hitRate: prompt ? read / prompt : 0,
    savedUsd: models.reduce((s, m) => s + m.savedUsd, 0),
    models,
    tips: tips.sort((a, b) => b.monthlySavingsUsd - a.monthlySavingsUsd).slice(0, 8),
  };
}
