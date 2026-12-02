import { listDatasets } from "@agentscope/db";
import Link from "next/link";
import { fmtAgo } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { NewDataset } from "./new-dataset";

export const dynamic = "force-dynamic";

export default async function DatasetsPage() {
  const { project } = await requireContext();
  const rows = await listDatasets(db, project.projectId);
  const now = Date.now();
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Datasets</h1>
        <span className="text-faint tabular">{rows.length}</span>
        <div className="ml-auto">
          <NewDataset />
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="flex-1 grid place-items-center p-8">
          <div className="max-w-md flex flex-col gap-2">
            <h2 className="text-[15px] font-semibold">No datasets yet</h2>
            <p className="text-muted">
              A dataset is a list of test cases (input + expected output) your agent should handle.
              Build one by opening a trace and pressing <b>+ Dataset</b> on any step, by importing a
              JSONL file, or by adding items by hand. Then run experiments over it with different
              prompts or models and compare the scores.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2">Name</th>
                <th className="font-medium py-2 pr-4 text-right">Items</th>
                <th className="font-medium py-2 pr-4 text-right">Experiments</th>
                <th className="font-medium py-2 pr-4 text-right">Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="group relative border-t border-line hover:bg-raised">
                  <td className="px-4 py-2">
                    <Link
                      href={`/datasets/${d.id}`}
                      className="font-medium group-hover:text-accent after:absolute after:inset-0"
                    >
                      {d.name}
                    </Link>
                    {d.description && <span className="ml-2 text-muted">{d.description}</span>}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular">{d.items}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular text-muted">
                    {d.experiments}
                  </td>
                  <td className="py-2 pr-4 text-right text-muted">{fmtAgo(d.createdAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
