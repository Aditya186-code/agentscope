import { stableStringify } from "@agentscope/replay";
import type { ExperimentResult, Score, ScorerConfig, ToolCall } from "@agentscope/schema";
import { type Judge, runScorer, scorerName } from "./scorers.ts";

export interface TaskMeta {
  traceId?: string;
  costUsd?: number;
  /** Tool spans the run made, for tool_* scorers. */
  toolCalls?: ToolCall[];
}

export interface EvalItem {
  id?: string | null;
  input: unknown;
  expected?: unknown;
}

/** Runs `task` over every item (bounded concurrency), then scores each output. */
export async function runExperiment(opts: {
  items: EvalItem[];
  /** Returns the output; may set `meta.traceId` / `meta.costUsd` to link the run's trace. */
  task: (input: unknown, item: EvalItem, meta: TaskMeta) => Promise<unknown>;
  scorers: ScorerConfig[];
  concurrency?: number;
  judge?: Judge;
  now?: () => number;
  onResult?: (r: ExperimentResult, done: number, total: number) => void;
}): Promise<ExperimentResult[]> {
  const now = opts.now ?? (() => performance.now());
  const results: ExperimentResult[] = new Array(opts.items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < opts.items.length) {
      const i = next++;
      const item = opts.items[i] as EvalItem;
      const t0 = now();
      let output: unknown;
      let error: string | undefined;
      const meta: TaskMeta = {};
      try {
        output = await opts.task(item.input, item, meta);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      const latencyMs = Math.round(now() - t0);
      const scores: Record<string, Score> = {};
      for (const s of opts.scorers)
        scores[scorerName(s)] = error
          ? { score: 0, reason: "Task failed" }
          : await runScorer(
              s,
              { input: item.input, output, expected: item.expected, toolCalls: meta.toolCalls },
              opts.judge,
            );
      const r: ExperimentResult = {
        itemId: item.id ?? null,
        input: item.input,
        expected: item.expected,
        output,
        error,
        scores,
        latencyMs,
        ...(meta.traceId ? { traceId: meta.traceId } : {}),
        ...(meta.costUsd !== undefined ? { costUsd: meta.costUsd } : {}),
      };
      results[i] = r;
      opts.onResult?.(r, ++done, opts.items.length);
    }
  };
  const n = Math.max(1, Math.min(opts.concurrency ?? 5, opts.items.length));
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}

export interface ExperimentSummary {
  items: number;
  errors: number;
  /** Mean score per scorer name. */
  scores: Record<string, number>;
  /** Mean of all scorer means (one headline number), null without scorers. */
  overall: number | null;
  costUsd: number;
  latencyP50Ms: number | null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function summarize(results: ExperimentResult[]): ExperimentSummary {
  const by: Record<string, number[]> = {};
  for (const r of results)
    for (const [name, s] of Object.entries(r.scores ?? {})) {
      by[name] ??= [];
      by[name].push(s.score);
    }
  const scores = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, mean(v) as number]));
  const lat = results
    .map((r) => r.latencyMs)
    .filter((n): n is number => typeof n === "number")
    .sort((a, b) => a - b);
  return {
    items: results.length,
    errors: results.filter((r) => r.error).length,
    scores,
    overall: mean(Object.values(scores)),
    costUsd: results.reduce((n, r) => n + (r.costUsd ?? 0), 0),
    latencyP50Ms: lat.length ? (lat[Math.floor((lat.length - 1) / 2)] as number) : null,
  };
}

/** Mean of an item's scores (null without scores), optionally only over `names`. */
export const itemScore = (r: ExperimentResult, names?: Set<string>): number | null =>
  mean(
    Object.entries(r.scores ?? {})
      .filter(([n]) => !names || names.has(n))
      .map(([, s]) => s.score),
  );

/** Results are matched by dataset item id, else by input. */
export const resultKey = (r: Pick<ExperimentResult, "itemId" | "input">) =>
  r.itemId ? `id:${r.itemId}` : `in:${stableStringify(r.input)}`;

export type ItemChange = "regressed" | "improved" | "same" | "added" | "removed";

export interface ComparedItem {
  key: string;
  input: unknown;
  expected: unknown;
  a: ExperimentResult | null;
  b: ExperimentResult | null;
  /** b − a of the item's mean score. */
  delta: number | null;
  change: ItemChange;
}

export interface Comparison {
  scorers: { name: string; a: number | null; b: number | null; delta: number | null }[];
  items: ComparedItem[];
  counts: Record<ItemChange, number>;
  a: ExperimentSummary;
  b: ExperimentSummary;
}

const EPS = 1e-9;

/** A vs B: per-scorer means and per-item deltas, regressions first. */
export function compareExperiments(a: ExperimentResult[], b: ExperimentResult[]): Comparison {
  const sa = summarize(a);
  const sb = summarize(b);
  const names = [...new Set([...Object.keys(sa.scores), ...Object.keys(sb.scores)])].sort();
  // Only scorers both runs have are comparable; "overall" and item deltas use those.
  const shared = new Set(names.filter((n) => n in sa.scores && n in sb.scores));
  if (shared.size > 0 && shared.size < names.length) {
    sa.overall = mean([...shared].map((n) => sa.scores[n] as number));
    sb.overall = mean([...shared].map((n) => sb.scores[n] as number));
  }
  const only = shared.size ? shared : undefined;
  const scorers = names.map((name) => {
    const x = sa.scores[name] ?? null;
    const y = sb.scores[name] ?? null;
    return { name, a: x, b: y, delta: x !== null && y !== null ? y - x : null };
  });

  const map = new Map<string, ComparedItem>();
  const entry = (r: ExperimentResult) => {
    const key = resultKey(r);
    let it = map.get(key);
    if (!it) {
      it = {
        key,
        input: r.input,
        expected: r.expected,
        a: null,
        b: null,
        delta: null,
        change: "same",
      };
      map.set(key, it);
    }
    return it;
  };
  for (const r of a) entry(r).a = r;
  for (const r of b) entry(r).b = r;

  const counts: Record<ItemChange, number> = {
    regressed: 0,
    improved: 0,
    same: 0,
    added: 0,
    removed: 0,
  };
  for (const it of map.values()) {
    if (!it.a) it.change = "added";
    else if (!it.b) it.change = "removed";
    else {
      const x = it.a.error ? 0 : itemScore(it.a, only);
      const y = it.b.error ? 0 : itemScore(it.b, only);
      it.delta = x !== null && y !== null ? y - x : null;
      it.change =
        it.delta === null || Math.abs(it.delta) < EPS
          ? "same"
          : it.delta < 0
            ? "regressed"
            : "improved";
    }
    counts[it.change]++;
  }
  const order: Record<ItemChange, number> = {
    regressed: 0,
    improved: 1,
    added: 2,
    removed: 3,
    same: 4,
  };
  const items = [...map.values()].sort(
    (x, y) => order[x.change] - order[y.change] || (x.delta ?? 0) - (y.delta ?? 0),
  );
  return { scorers, items, counts, a: sa, b: sb };
}
