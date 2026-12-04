import { listDatasets } from "@agentscope/db";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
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
      <PageHeader
        title="Datasets"
        description="Test cases (an input and the expected answer or tools) your agent should handle. Every real failure you fix should become one."
        actions={<NewDataset />}
      />
      {rows.length === 0 ? (
        <div className="px-6 py-8">
          <div className="max-w-xl flex flex-col gap-2 border border-dashed border-line-strong rounded-panel px-6 py-8">
            <h2 className="text-md font-semibold">No datasets yet</h2>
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
          <table className="w-full min-w-[640px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                <th className="font-medium pl-6 pr-4 py-2">Name</th>
                <th className="font-medium py-2 pr-4 text-right">Items</th>
                <th className="font-medium py-2 pr-4 text-right">Experiments</th>
                <th className="font-medium py-2 pr-6 text-right">Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="group relative border-t border-line hover:bg-raised">
                  <td className="pl-6 pr-4 py-2.5">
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
                  <td className="py-2 pr-6 text-right text-muted">{fmtAgo(d.createdAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
