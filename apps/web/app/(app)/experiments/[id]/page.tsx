import { getExperiment, listExperiments } from "@agentscope/db";
import type { ExperimentSummary } from "@agentscope/evals";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui";
import { fmtDelta, fmtScore, previousRuns, scoreTone } from "@/lib/evals";
import { fmtAgo, fmtCost, fmtDuration } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { Cell, ScoreChips, Tile } from "../parts";

export const dynamic = "force-dynamic";

export default async function ExperimentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { project } = await requireContext();
  const e = await getExperiment(db, project.projectId, id);
  if (!e) notFound();
  const s = e.summary as unknown as ExperimentSummary;
  const siblings = e.datasetId
    ? await listExperiments(db, project.projectId, { datasetId: e.datasetId })
    : [];
  const baseline = siblings.find((x) => x.id === previousRuns(siblings).get(e.id));
  const baseOverall = (baseline?.summary as unknown as ExperimentSummary | undefined)?.overall;
  const delta = baseOverall != null && s.overall != null ? s.overall - baseOverall : null;
  const ref = [e.branch, e.gitSha?.slice(0, 7)].filter(Boolean).join("@");

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-6 h-12 border-b border-line bg-surface">
        <Link href="/experiments" className="text-muted hover:text-fg">
          Experiments
        </Link>
        <span className="text-faint">/</span>
        <h1 className="font-semibold text-[14px] truncate">{e.name}</h1>
        {ref && <span className="text-faint font-mono text-[11px]">{ref}</span>}
        {e.datasetId && (
          <Link
            href={`/datasets/${e.datasetId}`}
            className="text-accent hover:underline text-[12px]"
          >
            {e.datasetName}
          </Link>
        )}
        <span className="ml-auto flex items-center gap-3">
          <span className="text-muted text-xs">{fmtAgo(e.createdAt)}</span>
          {baseline && (
            <Link
              href={`/experiments/compare?a=${baseline.id}&b=${e.id}`}
              className={buttonClass("primary", "sm")}
              title={`Previous run on this dataset: ${baseline.name}`}
            >
              Compare with previous ({fmtDelta(delta)} pts)
            </Link>
          )}
        </span>
      </div>

      <div className="flex flex-wrap border-b border-line">
        <Tile k="score" v={fmtScore(s.overall)} tone={scoreTone(s.overall)} />
        {Object.entries(s.scores ?? {}).map(([name, v]) => (
          <Tile key={name} k={name} v={fmtScore(v)} tone={scoreTone(v)} />
        ))}
        <Tile k="items" v={String(s.items)} />
        <Tile k="errors" v={String(s.errors)} tone={s.errors ? "text-error" : undefined} />
        <Tile k="cost" v={fmtCost(s.costUsd)} />
        <Tile k="p50" v={fmtDuration(s.latencyP50Ms)} />
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full min-w-[960px] border-collapse table-fixed">
          <thead className="sticky top-0 bg-bg z-10">
            <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
              <th className="font-medium px-4 py-2 w-12 text-right">#</th>
              <th className="font-medium py-2 pr-4">Input</th>
              <th className="font-medium py-2 pr-4">Expected</th>
              <th className="font-medium py-2 pr-4">Output</th>
              <th className="font-medium py-2 pr-4 w-40">Scores</th>
              <th className="font-medium py-2 pr-4 w-24 text-right">Time</th>
            </tr>
          </thead>
          <tbody>
            {e.results.map((r) => (
              <tr key={r.position} className="border-t border-line align-top hover:bg-raised">
                <td className="px-4 py-2 text-right text-faint font-mono tabular">
                  {r.position + 1}
                </td>
                <td className="py-2 pr-4">
                  <Cell value={r.input} />
                </td>
                <td className="py-2 pr-4 text-muted">
                  <Cell value={r.expected} />
                </td>
                <td className="py-2 pr-4">
                  <Cell value={r.output} error={r.error} />
                  {r.traceId && (
                    <Link
                      href={`/traces/${encodeURIComponent(r.traceId)}`}
                      className="block text-accent hover:underline text-[12px] mt-0.5"
                    >
                      trace →
                    </Link>
                  )}
                </td>
                <td className="py-2 pr-4">
                  <ScoreChips scores={r.scores} />
                </td>
                <td className="py-2 pr-4 text-right font-mono tabular text-muted text-[12px]">
                  {fmtDuration(r.latencyMs)}
                  {r.costUsd != null && <div>{fmtCost(r.costUsd)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
