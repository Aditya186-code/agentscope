import { listExperiments } from "@agentscope/db";
import type { ExperimentSummary } from "@agentscope/evals";
import { PageHeader } from "@/components/ui";
import { previousRuns } from "@/lib/eval-format";
import { fmtAgo, fmtCost, fmtDuration } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { type ExperimentRow, ExperimentTable } from "./experiment-table";

export const dynamic = "force-dynamic";

export default async function ExperimentsPage() {
  const { project } = await requireContext();
  const list = await listExperiments(db, project.projectId);
  const now = Date.now();
  const prev = previousRuns(list);
  const overallOf = new Map(
    list.map((e) => [e.id, (e.summary as unknown as ExperimentSummary).overall ?? null]),
  );
  const rows: ExperimentRow[] = list.map((e) => {
    const s = e.summary as unknown as ExperimentSummary;
    const baselineId = prev.get(e.id) ?? null;
    const base = baselineId ? overallOf.get(baselineId) : null;
    return {
      baselineId,
      delta: base != null && s.overall != null ? s.overall - base : null,
      id: e.id,
      name: e.name,
      datasetName: e.datasetName,
      ref: [e.branch, e.gitSha?.slice(0, 7)].filter(Boolean).join("@") || null,
      items: s.items ?? 0,
      errors: s.errors ?? 0,
      overall: s.overall ?? null,
      scores: Object.entries(s.scores ?? {}),
      cost: fmtCost(s.costUsd),
      p50: fmtDuration(s.latencyP50Ms),
      ago: fmtAgo(e.createdAt, now),
    };
  });

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <PageHeader
        title="Experiments"
        description="One run of your agent over a dataset, every output scored. Each run is compared with the previous run on the same dataset."
      />
      {rows.length === 0 ? (
        <div className="px-6 py-8">
          <div className="max-w-xl flex flex-col gap-2 text-muted border border-dashed border-line-strong rounded-panel px-6 py-8">
            <h2 className="text-[15px] font-semibold text-fg">No experiments yet</h2>
            <p>
              An experiment is one run of your agent over a dataset, with every output scored. Your
              agent runs on your machine (or in CI); the results are uploaded here so you can
              compare prompts and models side by side.
            </p>
            <pre className="font-mono text-[12px] bg-raised rounded-md p-2 text-fg">
              pnpm example:eval --dataset refunds --name "prompt v2"
            </pre>
            <p className="text-[12px]">
              Or upload JSON to <code className="font-mono">POST /v1/experiments</code> with your
              API key (see docs/guide/evals.md).
            </p>
          </div>
        </div>
      ) : (
        <ExperimentTable rows={rows} />
      )}
    </div>
  );
}
