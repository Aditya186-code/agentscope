import { listReplayBatches } from "@agentscope/db";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { fmtAgo } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ReplaysPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const { project } = await requireContext();
  const batches = await listReplayBatches(db, project.projectId);
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <PageHeader
        title="Batch replays"
        description="One prompt edit tested on up to 50 real runs. Tools aren't called again: recorded results are reused. Start one from a version on Prompts or from an issue."
      />
      {error === "no-runs" && (
        <p className="mx-6 mt-3 text-error text-xs">No replayable runs found for that source.</p>
      )}
      {batches.length === 0 ? (
        <div className="px-6 py-8">
          <div className="max-w-xl flex flex-col gap-3 text-muted border border-dashed border-line-strong rounded-panel px-6 py-8">
            <h2 className="text-md font-semibold text-fg">No batch replays yet</h2>
            <p>
              Test a prompt change on real traffic before you ship it: pick a prompt version on{" "}
              <Link href="/prompts" className="text-accent hover:underline">
                Prompts
              </Link>{" "}
              (or an issue), edit the system prompt, and replay up to 50 recent runs. Each one is
              marked fixed, broke, changed or the same.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[700px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                <th className="font-medium pl-6 pr-4 py-2">Batch</th>
                <th className="font-medium py-2 pr-4 text-right">Runs</th>
                <th className="font-medium py-2 pr-4 text-right">Fixed</th>
                <th className="font-medium py-2 pr-4 text-right">Broke</th>
                <th className="font-medium py-2 pr-4 text-right">Created</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className="group relative border-t border-line hover:bg-raised">
                  <td className="pl-6 pr-4 py-2.5">
                    <Link
                      href={`/replays/${b.id}`}
                      className="font-medium group-hover:text-accent after:absolute after:inset-0"
                    >
                      {b.name}
                    </Link>
                    <div className="text-[11px] text-faint">{b.source}</div>
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular">
                    {b.done < b.total ? `${b.done}/${b.total}` : b.total}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular text-ok">
                    {b.fixed || ""}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular text-error">
                    {b.broke || ""}
                  </td>
                  <td className="py-2.5 pr-4 text-right text-muted whitespace-nowrap">
                    {fmtAgo(b.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
