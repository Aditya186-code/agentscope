import { getExperiment } from "@agentscope/db";
import { compareExperiments, type ItemChange } from "@agentscope/evals";
import type { ExperimentResult } from "@agentscope/schema";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui";
import { fmtDelta, fmtScore, scoreTone } from "@/lib/evals";
import { fmtCost, fmtDuration } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { Cell, ScoreChips } from "../parts";

export const dynamic = "force-dynamic";

const CHANGES: { key: ItemChange; label: string; cls: string }[] = [
  { key: "regressed", label: "Regressed", cls: "text-error" },
  { key: "improved", label: "Improved", cls: "text-ok" },
  { key: "same", label: "Same", cls: "text-muted" },
  { key: "added", label: "Only in B", cls: "text-muted" },
  { key: "removed", label: "Only in A", cls: "text-muted" },
];

type Row =
  Awaited<ReturnType<typeof getExperiment>> extends infer E
    ? E extends { results: (infer R)[] }
      ? R
      : never
    : never;
const toResult = (r: Row): ExperimentResult => ({
  itemId: r.itemId,
  input: r.input,
  expected: r.expected,
  output: r.output,
  error: r.error ?? undefined,
  traceId: r.traceId ?? undefined,
  scores: r.scores,
  costUsd: r.costUsd == null ? undefined : Number(r.costUsd),
  latencyMs: r.latencyMs ?? undefined,
});

const deltaTone = (d: number | null, higherIsBetter = true) =>
  d == null || Math.abs(d) < 1e-9
    ? "text-muted"
    : d > 0 === higherIsBetter
      ? "text-ok"
      : "text-error";

export default async function CompareExperimentsPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; b?: string; show?: string }>;
}) {
  const { a, b, show } = await searchParams;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!a || !b || !uuid.test(a) || !uuid.test(b)) notFound();
  const { project } = await requireContext();
  const [ea, eb] = await Promise.all([
    getExperiment(db, project.projectId, a),
    getExperiment(db, project.projectId, b),
  ]);
  if (!ea || !eb) notFound();
  const c = compareExperiments(ea.results.map(toResult), eb.results.map(toResult));
  const filter = CHANGES.find((x) => x.key === show)?.key;
  // Regressions first (worst first), then improvements, then the rest in dataset order.
  const rank: Record<ItemChange, number> = {
    regressed: 0,
    improved: 1,
    added: 2,
    removed: 3,
    same: 4,
  };
  const ordered = c.items
    .map((it, i) => ({ it, i }))
    .sort(
      (x, y) =>
        rank[x.it.change] - rank[y.it.change] ||
        (x.it.change === "regressed" ? (x.it.delta ?? 0) - (y.it.delta ?? 0) : 0) ||
        (x.it.change === "improved" ? (y.it.delta ?? 0) - (x.it.delta ?? 0) : 0) ||
        x.i - y.i,
    )
    .map((x) => x.it);
  const items = filter ? ordered.filter((i) => i.change === filter) : ordered;
  const href = (s?: ItemChange) => `/experiments/compare?a=${a}&b=${b}${s ? `&show=${s}` : ""}`;
  const overallDelta =
    c.a.overall != null && c.b.overall != null ? c.b.overall - c.a.overall : null;
  const verdict =
    c.counts.regressed > 0 && (overallDelta ?? 0) <= 0
      ? { tone: "error" as const, text: "B is worse" }
      : c.counts.regressed > 0
        ? { tone: "warn" as const, text: "B is better overall, but some cases regressed" }
        : (overallDelta ?? 0) > 1e-9 || c.counts.improved > 0
          ? { tone: "ok" as const, text: "B is better, nothing regressed" }
          : { tone: "neutral" as const, text: "No change in scores" };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-6 h-12 border-b border-line bg-surface">
        <Link href="/experiments" className="text-muted hover:text-fg">
          Experiments
        </Link>
        <span className="text-faint">/</span>
        <h1 className="font-semibold text-[14px] truncate">
          <span className="text-faint">A</span> {ea.name} <span className="text-faint">↔ B</span>{" "}
          {eb.name}
        </h1>
        <Link
          href={`/experiments/compare?a=${b}&b=${a}${show ? `&show=${show}` : ""}`}
          className="ml-auto text-accent hover:underline text-[12px]"
        >
          Swap A ↔ B
        </Link>
      </div>

      <div className="flex-1 overflow-auto">
        <div className="px-6 pt-4 flex items-center gap-2 flex-wrap text-sm">
          <Badge tone={verdict.tone}>{verdict.text}</Badge>
          <span className="text-muted">
            overall{" "}
            <span className={`font-mono tabular font-medium ${deltaTone(overallDelta)}`}>
              {fmtDelta(overallDelta)} pts
            </span>
            {" · "}
            <span className="text-error">{c.counts.regressed} regressed</span>
            {" · "}
            <span className="text-ok">{c.counts.improved} improved</span>
            {" · "}
            {c.counts.same} same
          </span>
        </div>
        <div className="flex flex-wrap gap-8 px-6 py-3 border-b border-line">
          <table className="text-[13px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-faint text-right">
                <th className="text-left font-medium pr-6 pb-1">Scorer</th>
                <th className="font-medium pr-6 pb-1">A</th>
                <th className="font-medium pr-6 pb-1">B</th>
                <th className="font-medium pb-1">Δ pts</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular text-right">
              <tr className="font-semibold">
                <td className="text-left font-sans pr-6">overall</td>
                <td className={`pr-6 ${scoreTone(c.a.overall)}`}>{fmtScore(c.a.overall)}</td>
                <td className={`pr-6 ${scoreTone(c.b.overall)}`}>{fmtScore(c.b.overall)}</td>
                <td className={deltaTone(overallDelta)}>{fmtDelta(overallDelta)}</td>
              </tr>
              {c.scorers.map((s) => (
                <tr key={s.name}>
                  <td className="text-left font-sans pr-6 text-muted">{s.name}</td>
                  <td className={`pr-6 ${scoreTone(s.a)}`}>{fmtScore(s.a)}</td>
                  <td className={`pr-6 ${scoreTone(s.b)}`}>{fmtScore(s.b)}</td>
                  <td className={deltaTone(s.delta)}>{fmtDelta(s.delta)}</td>
                </tr>
              ))}
              <tr className="text-muted">
                <td className="text-left font-sans pr-6">cost</td>
                <td className="pr-6">{fmtCost(c.a.costUsd)}</td>
                <td className="pr-6">{fmtCost(c.b.costUsd)}</td>
                <td />
              </tr>
              <tr className="text-muted">
                <td className="text-left font-sans pr-6">p50</td>
                <td className="pr-6">{fmtDuration(c.a.latencyP50Ms)}</td>
                <td className="pr-6">{fmtDuration(c.b.latencyP50Ms)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <nav aria-label="Filter items" className="flex flex-col gap-1 text-[13px]">
            <Link href={href()} className={!filter ? "font-semibold" : "text-muted hover:text-fg"}>
              All items <span className="font-mono tabular">{c.items.length}</span>
            </Link>
            {CHANGES.filter((x) => c.counts[x.key] > 0).map((x) => (
              <Link
                key={x.key}
                href={href(x.key)}
                className={filter === x.key ? "font-semibold" : "hover:underline"}
              >
                <span className={x.cls}>{x.label}</span>{" "}
                <span className="font-mono tabular">{c.counts[x.key]}</span>
              </Link>
            ))}
          </nav>
        </div>

        <table className="w-full min-w-[1000px] border-collapse table-fixed">
          <thead className="sticky top-0 bg-bg z-10">
            <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
              <th className="font-medium pl-6 pr-4 py-2 w-[22%]">Input</th>
              <th className="font-medium py-2 pr-4">A output</th>
              <th className="font-medium py-2 pr-4 w-40">A scores</th>
              <th className="font-medium py-2 pr-4">B output</th>
              <th className="font-medium py-2 pr-4 w-40">B scores</th>
              <th className="font-medium py-2 pr-6 w-16 text-right">Δ</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr
                key={it.key}
                data-change={it.change}
                className={`border-t border-line align-top ${it.change === "regressed" ? "bg-error-soft/50 shadow-[inset_2px_0_0_var(--color-error)]" : it.change === "improved" ? "shadow-[inset_2px_0_0_var(--color-ok)]" : ""}`}
              >
                <td className="pl-6 pr-4 py-2">
                  <Cell value={it.input} />
                  {it.expected != null && (
                    <div className="mt-1 text-[12px] text-muted">
                      <span className="text-faint">expected </span>
                      <Cell value={it.expected} />
                    </div>
                  )}
                </td>
                <td className="py-2 pr-4">
                  {it.a ? <Cell value={it.a.output} error={it.a.error} /> : <Missing />}
                </td>
                <td className="py-2 pr-4 overflow-hidden">
                  {it.a && <ScoreChips scores={it.a.scores} />}
                </td>
                <td className="py-2 pr-4">
                  {it.b ? <Cell value={it.b.output} error={it.b.error} /> : <Missing />}
                </td>
                <td className="py-2 pr-4 overflow-hidden">
                  {it.b && <ScoreChips scores={it.b.scores} />}
                </td>
                <td
                  className={`py-2 pr-6 text-right font-mono tabular font-medium ${deltaTone(it.delta)}`}
                >
                  {it.delta == null ? "" : fmtDelta(it.delta)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Missing() {
  return <span className="text-faint text-[12px]">not in this run</span>;
}
