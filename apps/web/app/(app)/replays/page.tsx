import { listReplayBatches } from "@agentscope/db";
import Link from "next/link";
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
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Batch replays</h1>
        <span className="text-faint tabular">{batches.length}</span>
        <span className="ml-auto text-faint text-xs hidden md:inline">
          Start one from a version on Prompts or from an issue
        </span>
      </div>
      {error === "no-runs" && (
        <p className="mx-4 mt-3 text-error text-[12px]">
          No replayable runs found for that source.
        </p>
      )}
      {batches.length === 0 ? (
        <div className="flex-1 grid place-items-center p-8">
          <div className="max-w-lg flex flex-col gap-3 text-muted">
            <h2 className="text-[15px] font-semibold text-fg">No batch replays yet</h2>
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
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2">Batch</th>
                <th className="font-medium py-2 pr-4 text-right">Runs</th>
                <th className="font-medium py-2 pr-4 text-right">Fixed</th>
                <th className="font-medium py-2 pr-4 text-right">Broke</th>
                <th className="font-medium py-2 pr-4 text-right">Created</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className="group relative border-t border-line hover:bg-raised">
                  <td className="px-4 py-2.5">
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
