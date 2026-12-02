import { ISSUE_KINDS, type IssueStatus, listIssues } from "@agentscope/db";
import Link from "next/link";
import { fmtAgo } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { ListKeys } from "../traces/list-keys";
import { IssueRowActions } from "./issue-actions";

export const dynamic = "force-dynamic";

const TABS: { status: IssueStatus; label: string }[] = [
  { status: "open", label: "Open" },
  { status: "resolved", label: "Resolved" },
  { status: "ignored", label: "Ignored" },
];

export default async function IssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status: raw } = await searchParams;
  const status: IssueStatus = TABS.some((t) => t.status === raw) ? (raw as IssueStatus) : "open";
  const { project } = await requireContext();
  const issues = await listIssues(db, project.projectId, { status });
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Issues</h1>
        <nav className="flex gap-1 ml-2" aria-label="Status">
          {TABS.map((t) => (
            <Link
              key={t.status}
              href={t.status === "open" ? "/issues" : `/issues?status=${t.status}`}
              aria-current={t.status === status ? "page" : undefined}
              className={`px-2 py-0.5 rounded-md text-[12px] ${t.status === status ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <span className="text-faint tabular">{issues.length}</span>
        <span className="ml-auto text-faint text-xs hidden md:inline">
          Detected automatically about 30 s after a run ends
        </span>
      </div>

      {issues.length === 0 ? (
        <EmptyState status={status} />
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2">Issue</th>
                <th className="font-medium py-2 pr-4">Agent</th>
                <th className="font-medium py-2 pr-4 text-right">Runs</th>
                <th className="font-medium py-2 pr-4 text-right">Last seen</th>
                <th className="font-medium py-2 pr-4 text-right">First seen</th>
                <th className="font-medium py-2 pr-4 w-24" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {issues.map((i) => (
                <tr
                  key={i.id}
                  data-row
                  data-href={`/issues/${i.id}`}
                  className="group relative border-t border-line hover:bg-raised data-[active=true]:bg-accent-soft"
                >
                  <td className="px-4 py-2.5 max-w-[560px]">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <Link
                        href={`/issues/${i.id}`}
                        className="font-medium truncate group-hover:text-accent after:absolute after:inset-0"
                        prefetch={false}
                      >
                        {i.title}
                      </Link>
                      <span className="text-[11px] text-faint">{ISSUE_KINDS[i.kind].label}</span>
                    </div>
                  </td>
                  <td className="py-2.5 pr-4 text-muted truncate max-w-[200px]">{i.agent}</td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular">{i.count}</td>
                  <td className="py-2.5 pr-4 text-right text-muted whitespace-nowrap">
                    {fmtAgo(i.lastSeen, now)}
                  </td>
                  <td className="py-2.5 pr-4 text-right text-faint whitespace-nowrap">
                    {fmtAgo(i.firstSeen, now)}
                  </td>
                  <td className="py-2.5 pr-4 text-right relative z-[1]">
                    <IssueRowActions id={i.id} status={i.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ListKeys autoRefresh={status === "open"} />
    </div>
  );
}

function EmptyState({ status }: { status: IssueStatus }) {
  if (status !== "open")
    return <div className="flex-1 grid place-items-center p-8 text-muted">No {status} issues.</div>;
  return (
    <div className="flex-1 grid place-items-center p-8">
      <div className="max-w-lg flex flex-col gap-3 text-muted">
        <h2 className="text-[15px] font-semibold text-fg">No open issues</h2>
        <p>
          Every finished run is checked for the ways agents usually go wrong, and matching runs are
          grouped into one issue:
        </p>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px]">
          {Object.values(ISSUE_KINDS).map((k) => (
            <li key={k.label} title={k.explain}>
              · {k.label}
            </li>
          ))}
        </ul>
        <p className="text-[12px]">
          Get a Slack message for each new issue under Settings → Alerts.
        </p>
      </div>
    </div>
  );
}
