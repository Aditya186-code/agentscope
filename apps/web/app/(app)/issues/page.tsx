import {
  ISSUE_KINDS,
  type IssueKind,
  type IssueStatus,
  issueDailyCountsMany,
  listIssues,
} from "@agentscope/db";
import Link from "next/link";
import { Badge, PageHeader, Segmented } from "@/components/ui";
import { fmtAgo } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { ListKeys } from "../traces/list-keys";
import { IssueRowActions } from "./issue-actions";
import { KIND_TONE, Trend } from "./parts";

export const dynamic = "force-dynamic";

const TABS: { status: IssueStatus; label: string }[] = [
  { status: "open", label: "Open" },
  { status: "resolved", label: "Resolved" },
  { status: "ignored", label: "Ignored" },
];

const DAY = 86_400_000;

export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status: raw } = await searchParams;
  const status: IssueStatus = TABS.some((t) => t.status === raw) ? (raw as IssueStatus) : "open";
  const { project } = await requireContext();
  const issues = await listIssues(db, project.projectId, { status });
  const trends = await issueDailyCountsMany(
    db,
    issues.map((i) => i.id),
    14,
  );
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <PageHeader
        title="Issues"
        description="Failures grouped like crashes: one issue per kind of problem, with the runs behind it. Each run is checked about 30 s after it ends."
      >
        <Segmented
          label="Status"
          items={TABS.map((t) => ({
            href: t.status === "open" ? "/issues" : `/issues?status=${t.status}`,
            label: t.label,
            active: t.status === status,
            count: t.status === status ? issues.length : undefined,
          }))}
        />
      </PageHeader>

      {issues.length === 0 ? (
        <Empty status={status} />
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[860px] table-fixed border-collapse">
            <colgroup>
              <col />
              <col className="w-[132px]" />
              <col className="w-[72px]" />
              <col className="w-[170px]" />
              <col className="w-[96px]" />
              <col className="w-[96px]" />
              <col className="w-[132px]" />
            </colgroup>
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                <th className="font-medium pl-6 pr-4 py-2">Issue</th>
                <th className="font-medium pr-4 py-2">Last 14 days</th>
                <th className="font-medium pr-4 py-2 text-right">Runs</th>
                <th className="font-medium pr-4 py-2">Agent</th>
                <th className="font-medium pr-4 py-2 text-right">Last seen</th>
                <th className="font-medium pr-4 py-2 text-right">First seen</th>
                <th className="pr-6 py-2" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {issues.map((i) => {
                const fresh = i.firstSeen && now - new Date(i.firstSeen).getTime() < DAY;
                return (
                  <tr
                    key={i.id}
                    data-row
                    data-href={`/issues/${i.id}`}
                    className="group relative border-t border-line hover:bg-raised data-[active=true]:bg-accent-soft"
                  >
                    <td className="pl-6 pr-4 py-2.5">
                      <Link
                        href={`/issues/${i.id}`}
                        className="block font-medium truncate group-hover:text-accent after:absolute after:inset-0"
                        prefetch={false}
                        title={i.title}
                      >
                        {i.title}
                      </Link>
                      <span className="mt-1 flex items-center gap-1.5 min-w-0">
                        <Badge tone={KIND_TONE[i.kind]}>{ISSUE_KINDS[i.kind].label}</Badge>
                        {fresh && i.status === "open" && <Badge tone="accent">New</Badge>}
                        {i.culprit && (
                          <span className="text-2xs font-mono text-faint truncate">
                            at {i.culprit}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="pr-4 py-2.5">
                      <Trend days={trends.get(i.id) ?? []} tone={KIND_TONE[i.kind]} />
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular">{i.count}</td>
                    <td className="pr-4 py-2.5 text-muted truncate" title={i.agent}>
                      {i.agent}
                    </td>
                    <td className="pr-4 py-2.5 text-right text-muted whitespace-nowrap">
                      {fmtAgo(i.lastSeen, now)}
                    </td>
                    <td className="pr-4 py-2.5 text-right text-faint whitespace-nowrap">
                      {fmtAgo(i.firstSeen, now)}
                    </td>
                    <td className="pr-6 py-2.5 text-right relative z-[1]">
                      <IssueRowActions id={i.id} status={i.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ListKeys autoRefresh={status === "open"} />
    </div>
  );
}

function Empty({ status }: { status: IssueStatus }) {
  if (status !== "open") return <div className="px-6 py-10 text-muted">No {status} issues.</div>;
  return (
    <div className="px-6 py-8">
      <div className="max-w-xl border border-dashed border-line-strong rounded-panel px-6 py-8">
        <h2 className="text-md font-semibold">No open issues</h2>
        <p className="mt-1 text-muted">
          Every finished run is checked for the ways agents usually go wrong. Matching runs are
          grouped into one issue:
        </p>
        <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
          {(Object.keys(ISSUE_KINDS) as IssueKind[]).map((k) => (
            <li key={k} title={ISSUE_KINDS[k].explain} className="flex items-center gap-2">
              <Badge tone={KIND_TONE[k]}>{ISSUE_KINDS[k].label}</Badge>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">
          Get a Slack message for each new issue under{" "}
          <Link href="/settings?tab=alerts" className="text-accent hover:underline">
            Settings → Alerts
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
