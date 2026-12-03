import { randomUUID } from "node:crypto";
import {
  checkFailOn,
  compareExperiments,
  type Judge,
  markdownSummary,
  parseFailOn,
  type RuleCheck,
  runExperiment,
  summarize,
} from "@agentscope/evals";
import { ScorerConfig } from "@agentscope/schema";
import { AgentScope } from "@agentscope/sdk";
import { createApi } from "./api.ts";

export interface EvalRunOptions {
  dataset: string;
  entry: string;
  name?: string;
  concurrency?: number;
  baseline?: string;
  failOn?: string;
  summary?: string;
  json?: string;
  upload?: boolean;
  endpoint: string;
  apiKey: string;
  /** Web app URL for links in the summary (default: derived from AGENTSCOPE_APP_URL). */
  appUrl?: string;
}

/** What an eval entry file may export. */
export interface EvalModule {
  default?: EvalTask;
  task?: EvalTask;
  scorers?: unknown[];
  judge?: Judge;
  concurrency?: number;
}
export type EvalTask = (input: unknown, ctx: { item: unknown; expected: unknown }) => unknown;

export interface RunDeps {
  importEntry: (path: string) => Promise<EvalModule>;
  fetch?: typeof fetch;
  git: { sha?: string; branch?: string };
  writeFile: (path: string, text: string) => Promise<void>;
  log: (line: string) => void;
  progress?: (done: number, total: number) => void;
  /** Builds a Claude judge when a scorer needs one and the entry didn't export it. */
  defaultJudge?: () => Judge | undefined;
}

export interface RunOutcome {
  exitCode: 0 | 1;
  experimentId: string;
  checks: RuleCheck[];
  markdown: string;
}

const pct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);

/** `agentscope eval run`: dataset → task → scores → upload → baseline compare → verdict. */
export async function runEval(o: EvalRunOptions, deps: RunDeps): Promise<RunOutcome> {
  const rules = parseFailOn(o.failOn); // fail fast on a typo, before running anything
  const api = createApi({ endpoint: o.endpoint, apiKey: o.apiKey, fetch: deps.fetch });

  const mod = await deps.importEntry(o.entry);
  const task = mod.task ?? mod.default;
  if (typeof task !== "function")
    throw new Error(`${o.entry} must export a function: export default async (input) => output`);
  const scorers = (mod.scorers ?? []).map((s, i) => {
    const parsed = ScorerConfig.safeParse(s);
    if (!parsed.success)
      throw new Error(`scorers[${i}] in ${o.entry} is invalid: ${parsed.error.issues[0]?.message}`);
    return parsed.data;
  });

  const dataset = await api.dataset(o.dataset);
  if (dataset.items.length === 0) throw new Error(`Dataset "${dataset.name}" has no items.`);
  if (scorers.length === 0 && dataset.items.some((i) => i.expected != null))
    scorers.push({ type: "exact" }); // sensible default when the dataset has answers
  const needsJudge = scorers.some((s) => s.type === "llm_judge");
  const judge = mod.judge ?? (needsJudge ? deps.defaultJudge?.() : undefined);
  if (needsJudge && !judge) {
    // Scoring 0 would look like a regression; leave the judge out instead.
    deps.log("! skipping llm_judge scorers: set ANTHROPIC_API_KEY or export `judge`");
    for (let i = scorers.length - 1; i >= 0; i--)
      if (scorers[i]?.type === "llm_judge") scorers.splice(i, 1);
  }

  const name =
    o.name ?? [deps.git.branch, deps.git.sha?.slice(0, 7)].filter(Boolean).join("@") ?? "eval";
  deps.log(
    `▶ ${name || "eval"} · dataset "${dataset.name}" (${dataset.items.length} items) · ${scorers.map((s) => s.name ?? s.type).join(", ") || "no scorers"}`,
  );

  // Each item runs inside a trace; spans from the user's own AgentScope nest under it.
  const scope = new AgentScope({ apiKey: o.apiKey, endpoint: o.endpoint });
  const results = await runExperiment({
    items: dataset.items,
    scorers,
    judge,
    concurrency: o.concurrency ?? mod.concurrency ?? 5,
    task: (input, item, meta) => {
      meta.toolCalls = [];
      return scope.trace(
        `eval: ${name || dataset.name}`,
        // Tool spans (from any AgentScope instance) are recorded for tool_* scorers.
        { type: "agent", input, tags: ["eval"], toolCalls: meta.toolCalls },
        (span) => {
          meta.traceId = span.traceId;
          return task(input, { item, expected: (item as { expected?: unknown }).expected });
        },
      );
    },
    onResult: (_r, done, total) => deps.progress?.(done, total),
  });
  await scope.flush();

  const summary = summarize(results);
  const experimentId = randomUUID();
  // Baseline first (so we never compare against ourselves), then upload.
  const base =
    o.baseline !== undefined ? await api.baseline(dataset.name, o.baseline || undefined) : null;
  if (o.baseline !== undefined && !base)
    deps.log(
      `! no baseline experiment on ${o.baseline ? `branch "${o.baseline}"` : "this dataset"} yet`,
    );
  const comparison = base ? compareExperiments(base.results, results) : null;
  const checks = checkFailOn(rules, summary, comparison);

  if (o.upload !== false)
    await api.upload({
      id: experimentId,
      name: name || dataset.name,
      datasetId: dataset.id,
      gitSha: deps.git.sha,
      branch: deps.git.branch,
      scorers,
      metadata: { entry: o.entry, ...(base ? { baseline: base.id } : {}) },
      results,
    });

  const app = o.appUrl?.replace(/\/$/, "");
  const markdown = markdownSummary({
    name: name || dataset.name,
    dataset: dataset.name,
    url: app && o.upload !== false ? `${app}/experiments/${experimentId}` : undefined,
    summary,
    baseline: base
      ? {
          name: base.name,
          url: app ? `${app}/experiments/compare?a=${base.id}&b=${experimentId}` : undefined,
          comparison: comparison as NonNullable<typeof comparison>,
        }
      : null,
    checks,
  });

  deps.log("");
  deps.log(
    `  overall ${pct(summary.overall)}${comparison ? ` (baseline ${pct(comparison.a.overall)})` : ""}`,
  );
  for (const [k, v] of Object.entries(summary.scores)) deps.log(`  ${k}: ${pct(v)}`);
  if (summary.errors) deps.log(`  ${summary.errors} item(s) threw`);
  if (comparison)
    deps.log(
      `  ${comparison.counts.regressed} regressed · ${comparison.counts.improved} improved · ${comparison.counts.same} same`,
    );
  for (const c of checks)
    deps.log(
      `  ${c.skipped ? "–" : c.failed ? "✗" : "✓"} ${c.rule.raw}${c.skipped ? ` (skipped: ${c.skipped})` : ""}`,
    );
  if (app && o.upload !== false) deps.log(`  → ${app}/experiments/${experimentId}`);

  if (o.summary) await deps.writeFile(o.summary, markdown);
  if (o.json)
    await deps.writeFile(
      o.json,
      JSON.stringify({ experimentId, summary, checks, results }, null, 2),
    );
  const failed = checks.some((c) => c.failed);
  deps.log(failed ? "\n✗ eval failed (--fail-on)" : "\n✓ eval passed");
  return { exitCode: failed ? 1 : 0, experimentId, checks, markdown };
}
