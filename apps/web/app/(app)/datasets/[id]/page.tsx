import {
  getDataset,
  listDatasetItems,
  listExperiments,
  MAX_DATASET_ITEMS_SHOWN,
} from "@agentscope/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { fmtScore, scoreTone } from "@/lib/evals";
import { fmtAgo, previewInput } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { DatasetTools, ItemActions } from "./dataset-tools";

export const dynamic = "force-dynamic";

export default async function DatasetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { project } = await requireContext();
  const pid = project.projectId;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const dataset = await getDataset(db, pid, id);
  if (!dataset) notFound();
  const [items, exps] = await Promise.all([
    listDatasetItems(db, pid, id),
    listExperiments(db, pid, { datasetId: id, limit: 20 }),
  ]);
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <Link href="/datasets" className="text-muted hover:text-fg">
          Datasets
        </Link>
        <span className="text-faint">/</span>
        <h1 className="font-semibold text-[14px] truncate">{dataset.name}</h1>
        <span className="text-faint tabular">
          {items.length}
          {items.length >= MAX_DATASET_ITEMS_SHOWN ? "+" : ""} items
        </span>
        <div className="ml-auto">
          <DatasetTools datasetId={id} name={dataset.name} />
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {exps.length > 0 && (
          <section className="px-4 py-3 border-b border-line">
            <h2 className="text-[11px] uppercase tracking-wider text-faint mb-1.5">
              Recent experiments
            </h2>
            <ul className="flex flex-wrap gap-2">
              {exps.map((e) => {
                const overall = (e.summary as { overall?: number | null }).overall ?? null;
                return (
                  <li key={e.id}>
                    <Link
                      href={`/experiments/${e.id}`}
                      className="inline-flex items-baseline gap-2 px-2.5 py-1 rounded-md border border-line hover:border-accent"
                    >
                      <span className="font-medium">{e.name}</span>
                      <span className={`font-mono tabular text-[12px] ${scoreTone(overall)}`}>
                        {fmtScore(overall)}
                      </span>
                      <span className="text-faint text-[11px]">{fmtAgo(e.createdAt, now)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {items.length === 0 ? (
          <div className="p-8 max-w-lg text-muted flex flex-col gap-2">
            <p>
              No items yet. Add them from a trace (<b>+ Dataset</b> in the span inspector), by hand,
              or import a JSONL file with one item per line:
            </p>
            <pre className="font-mono text-[12px] bg-raised rounded-md p-2">
              {'{"input": {"question": "Refund order 4471?"}, "expected": "Refund issued"}'}
            </pre>
          </div>
        ) : (
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2 w-10 text-right">#</th>
                <th className="font-medium py-2 pr-4">Input</th>
                <th className="font-medium py-2 pr-4">Expected</th>
                <th className="font-medium py-2 pr-4">Source</th>
                <th className="font-medium py-2 pr-4 w-24" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={it.id} className="border-t border-line hover:bg-raised align-top">
                  <td className="px-4 py-2 text-right text-faint font-mono tabular">{i + 1}</td>
                  <td className="py-2 pr-4 max-w-[420px] truncate" title={JSON.stringify(it.input)}>
                    {previewInput(it.input, 140)}
                  </td>
                  <td className="py-2 pr-4 max-w-[320px] truncate text-muted">
                    {it.expected == null ? (
                      <span className="text-faint">—</span>
                    ) : (
                      previewInput(it.expected, 120)
                    )}
                  </td>
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {it.sourceTraceId ? (
                      <Link
                        href={`/traces/${encodeURIComponent(it.sourceTraceId)}${it.sourceSpanId ? `?span=${encodeURIComponent(it.sourceSpanId)}` : ""}`}
                        className="text-accent hover:underline text-[12px]"
                      >
                        trace →
                      </Link>
                    ) : (
                      <span className="text-faint text-[12px]">manual</span>
                    )}
                  </td>
                  <td className="py-2 pr-4">
                    <ItemActions datasetId={id} itemId={it.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
