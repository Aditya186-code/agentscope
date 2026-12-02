import type { Comparison, ExperimentSummary } from "./experiment.ts";

/**
 * `--fail-on` rules, comma-separated: `<metric><op><value>`.
 *   metric: score | score:<scorer name> | cost | latency | errors | regressions
 *   op:     < or >
 *   value:  0.8 (absolute) · -0.05 / +2 (signed = change vs baseline) · +20% (relative change)
 * e.g. "score<-0.05,cost>+20%,errors>0"
 */
export interface FailRule {
  raw: string;
  metric: "score" | "cost" | "latency" | "errors" | "regressions";
  scorer?: string;
  op: "<" | ">";
  value: number;
  mode: "absolute" | "delta" | "percent";
}

const RULE =
  /^(score(?::(.+?))?|cost|latency|errors|regressions)\s*([<>])\s*([+-]?)(\d+(?:\.\d+)?)(%?)$/;

export function parseFailOn(spec: string | undefined): FailRule[] {
  if (!spec?.trim()) return [];
  return spec.split(",").map((part) => {
    const raw = part.trim();
    const m = raw.match(RULE);
    if (!m)
      throw new Error(
        `Bad --fail-on rule "${raw}". Use e.g. score<-0.05, score:accuracy<0.8, cost>+20%, errors>0`,
      );
    const [, metricRaw, scorer, op, sign, num, pct] = m;
    const metric = (metricRaw?.startsWith("score") ? "score" : metricRaw) as FailRule["metric"];
    const value = Number(num) * (sign === "-" ? -1 : 1);
    const mode = pct ? "percent" : sign ? "delta" : "absolute";
    if (metric === "regressions" && mode !== "absolute")
      throw new Error(`"${raw}": regressions is a count, use e.g. regressions>0`);
    return { raw, metric, scorer: scorer?.trim(), op: op as "<" | ">", value, mode };
  });
}

export interface RuleCheck {
  rule: FailRule;
  /** The number the rule was tested on (absolute value, delta, or % change). */
  actual: number | null;
  failed: boolean;
  /** Why the rule couldn't be checked (no baseline, unknown scorer, …). */
  skipped?: string;
}

function metricOf(rule: FailRule, s: ExperimentSummary): number | null {
  switch (rule.metric) {
    case "score":
      return rule.scorer ? (s.scores[rule.scorer] ?? null) : s.overall;
    case "cost":
      return s.costUsd;
    case "latency":
      return s.latencyP50Ms;
    case "errors":
      return s.errors;
    case "regressions":
      return null;
  }
}

/** Evaluates rules against this run and (optionally) its comparison with a baseline. */
export function checkFailOn(
  rules: FailRule[],
  current: ExperimentSummary,
  comparison?: Comparison | null,
): RuleCheck[] {
  return rules.map((rule) => {
    let actual: number | null;
    if (rule.metric === "regressions") {
      if (!comparison) return { rule, actual: null, failed: false, skipped: "no baseline" };
      actual = comparison.counts.regressed;
    } else {
      const cur = metricOf(rule, current);
      if (cur === null)
        return {
          rule,
          actual: null,
          failed: false,
          skipped: rule.scorer ? `no scorer "${rule.scorer}"` : "no value",
        };
      if (rule.mode === "absolute") actual = cur;
      else {
        if (!comparison) return { rule, actual: null, failed: false, skipped: "no baseline" };
        const base = metricOf(rule, comparison.a);
        if (base === null)
          return { rule, actual: null, failed: false, skipped: "baseline has no value" };
        actual =
          rule.mode === "delta"
            ? cur - base
            : base === 0
              ? cur === 0
                ? 0
                : Number.POSITIVE_INFINITY
              : ((cur - base) / Math.abs(base)) * 100;
      }
    }
    const failed = rule.op === "<" ? actual < rule.value : actual > rule.value;
    return { rule, actual, failed };
  });
}

const pct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);
const pts = (d: number | null | undefined) =>
  d == null
    ? ""
    : Math.abs(d) < 1e-9
      ? "±0"
      : `${d > 0 ? "+" : "−"}${Math.round(Math.abs(d) * 100)}`;
const usd = (n: number) => (n === 0 ? "$0" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const ms = (n: number | null) =>
  n == null ? "—" : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`;
const cell = (v: unknown, max = 80) => {
  const s = (typeof v === "string" ? v : (JSON.stringify(v) ?? ""))
    .replace(/\s+/g, " ")
    .replace(/\|/g, "\\|");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const fmtActual = (c: RuleCheck) =>
  c.actual === null
    ? "—"
    : c.rule.mode === "percent"
      ? `${c.actual > 0 ? "+" : ""}${Number.isFinite(c.actual) ? c.actual.toFixed(1) : "∞"}%`
      : c.rule.metric === "score"
        ? c.rule.mode === "delta"
          ? `${c.actual > 0 ? "+" : ""}${c.actual.toFixed(3)}`
          : c.actual.toFixed(3)
        : String(Number(c.actual.toFixed(4)));

/** Hidden marker so the GitHub Action updates its own comment instead of adding one per push. */
export const COMMENT_MARKER = "<!-- agentscope-eval -->";

/** PR-comment markdown for one run (and its comparison with the baseline). */
export function markdownSummary(o: {
  name: string;
  dataset: string;
  url?: string;
  summary: ExperimentSummary;
  baseline?: { name: string; url?: string; comparison: Comparison } | null;
  checks: RuleCheck[];
}): string {
  const failed = o.checks.filter((c) => c.failed);
  const head = failed.length
    ? `### ❌ AgentScope eval failed: ${failed.length} rule${failed.length === 1 ? "" : "s"} broken`
    : "### ✅ AgentScope eval passed";
  const lines = [COMMENT_MARKER, head, ""];
  const run = o.url ? `[${o.name}](${o.url})` : `**${o.name}**`;
  const base = o.baseline
    ? o.baseline.url
      ? `[${o.baseline.name}](${o.baseline.url})`
      : `**${o.baseline.name}**`
    : null;
  lines.push(
    `${run} on dataset \`${o.dataset}\` · ${o.summary.items} items${o.summary.errors ? ` · ${o.summary.errors} errors` : ""}${base ? ` · baseline ${base}` : " · no baseline"}`,
    "",
  );

  const c = o.baseline?.comparison;
  const names = Object.keys(o.summary.scores).sort();
  if (c) {
    lines.push("| | baseline | this run | Δ pts |", "| --- | ---: | ---: | ---: |");
    lines.push(
      `| **overall** | ${pct(c.a.overall)} | **${pct(o.summary.overall)}** | ${pts(c.a.overall != null && o.summary.overall != null ? o.summary.overall - c.a.overall : null)} |`,
    );
    for (const s of c.scorers)
      lines.push(`| ${s.name} | ${pct(s.a)} | ${pct(s.b)} | ${pts(s.delta)} |`);
    lines.push(`| cost | ${usd(c.a.costUsd)} | ${usd(o.summary.costUsd)} | |`);
    lines.push(`| p50 latency | ${ms(c.a.latencyP50Ms)} | ${ms(o.summary.latencyP50Ms)} | |`);
    lines.push(
      "",
      `Items: ${c.counts.regressed} regressed · ${c.counts.improved} improved · ${c.counts.same} same${c.counts.added ? ` · ${c.counts.added} new` : ""}${c.counts.removed ? ` · ${c.counts.removed} missing` : ""}`,
    );
    const worst = c.items.filter((i) => i.change === "regressed").slice(0, 5);
    if (worst.length) {
      lines.push(
        "",
        "<details><summary>Regressed items</summary>",
        "",
        "| input | baseline | this run | Δ |",
        "| --- | --- | --- | ---: |",
      );
      for (const i of worst)
        lines.push(
          `| ${cell(i.input, 60)} | ${cell(i.a?.error ?? i.a?.output)} | ${cell(i.b?.error ?? i.b?.output)} | ${pts(i.delta)} |`,
        );
      lines.push("", "</details>");
    }
  } else {
    lines.push(
      "| scorer | score |",
      "| --- | ---: |",
      `| **overall** | **${pct(o.summary.overall)}** |`,
    );
    for (const n of names) lines.push(`| ${n} | ${pct(o.summary.scores[n])} |`);
    lines.push(
      `| cost | ${usd(o.summary.costUsd)} |`,
      `| p50 latency | ${ms(o.summary.latencyP50Ms)} |`,
    );
  }

  if (o.checks.length) {
    lines.push("", "| rule | actual | |", "| --- | ---: | :---: |");
    for (const ch of o.checks)
      lines.push(
        `| \`${ch.rule.raw}\` | ${fmtActual(ch)} | ${ch.skipped ? `skipped (${ch.skipped})` : ch.failed ? "❌" : "✅"} |`,
      );
  }
  return `${lines.join("\n")}\n`;
}
