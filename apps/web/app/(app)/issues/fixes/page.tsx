import { listFixes } from "@agentscope/db";
import Link from "next/link";
import { PageHeader, Segmented } from "@/components/ui";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { FixList } from "../fixes";
import { issueTabs } from "../parts";

export const dynamic = "force-dynamic";

export default async function FixesPage() {
  const { project } = await requireContext();
  const fixes = await listFixes(db, project.projectId, { limit: 100 });
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <PageHeader
        title="Fixes"
        description="Fixes proven by replaying an issue's runs: what changed, how many runs it fixed, and whether the issue stopped after it shipped."
      >
        <Segmented label="Status" items={issueTabs("fixes", fixes.length)} />
      </PageHeader>
      <div className="flex-1 overflow-auto">
        {fixes.length === 0 ? (
          <div className="max-w-[640px] mx-auto px-6 py-12 text-center flex flex-col gap-2">
            <h2 className="font-semibold">No fixes yet</h2>
            <p className="text-muted">
              Open an{" "}
              <Link href="/issues" className="text-accent hover:underline">
                issue
              </Link>
              , ask &ldquo;Why did this fail?&rdquo;, then <em>Test this fix</em>. When the replays
              fix runs and break none, <em>Ship this fix</em> saves it here with a regression
              dataset and a command that applies it with Claude Code.
            </p>
          </div>
        ) : (
          <div className="max-w-[1040px] mx-auto px-6 py-6">
            <div className="rounded-panel border border-line bg-surface">
              <FixList fixes={fixes} showIssue />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
