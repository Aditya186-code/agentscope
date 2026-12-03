import { getIssue, ISSUE_KINDS, issueDailyCounts, listIssueTraces } from "@agentscope/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { fmtAgo } from "@/lib/format";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { IssueRowActions } from "../issue-actions";

export const dynamic = "force-dynamic";

const traceHref = (traceId: string, spanId: string) =>
  `/traces/${encodeURIComponent(traceId)}?span=${encodeURIComponent(spanId)}`;

export default async function IssuePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { project } = await requireContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // One round trip: the per-issue queries run alongside the (project-scoped) lookup and
  // are discarded if the issue isn't in this project.
  const [issue, traces, days] = await Promise.all([
    getIssue(db, project.projectId, id),
    listIssueTraces(db, id, 50),
    issueDailyCounts(db, id, 14),
  ]);
  if (!issue) notFound();
  const kind = ISSUE_KINDS[issue.kind];
  const max = Math.max(1, ...days.map((d) => d.n));
  const now = Date.now();
  const latest = traces[0];

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[920px] mx-auto px-6 py-6 flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Link href="/issues" className="text-muted hover:text-fg text-[12px]">
            ← Issues
          </Link>
          <div className="flex items-start gap-3 flex-wrap">
            <h1 className="text-[18px] font-semibold tracking-tight flex-1 min-w-0 break-words">
              {issue.title}
            </h1>
            <IssueRowActions id={issue.id} status={issue.status} compact={false} />
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[12px]">
            <span className="px-2 py-0.5 rounded-full bg-error-soft text-error font-medium">
              {kind.label}
            </span>
            {issue.status !== "open" && (
              <span className="px-2 py-0.5 rounded-full bg-raised text-muted">{issue.status}</span>
            )}
            <span className="text-muted">
              agent <span className="text-fg">{issue.agent}</span>
            </span>
            {issue.culprit && (
              <span className="text-muted">
                · step <span className="font-mono text-fg">{issue.culprit}</span>
              </span>
            )}
          </div>
          <p className="text-muted max-w-[680px]">{kind.explain}</p>
        </div>

        <div className="grid sm:grid-cols-[repeat(3,minmax(0,1fr))_2fr] gap-px bg-line border border-line rounded-lg overflow-hidden">
          <Stat k="Runs" v={String(issue.count)} />
          <Stat k="First seen" v={fmtAgo(issue.firstSeen, now)} />
          <Stat k="Last seen" v={fmtAgo(issue.lastSeen, now)} />
          <div className="bg-surface px-4 py-3 flex flex-col gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-faint">Last 14 days</span>
            <div className="flex items-end gap-[3px] h-8" role="img" aria-label="Runs per day">
              {days.map((d) => (
                <span
                  key={d.day}
                  title={`${d.day}: ${d.n}`}
                  className={`flex-1 rounded-sm ${d.n ? "bg-error" : "bg-raised"}`}
                  style={{ height: `${d.n ? Math.max(12, (d.n / max) * 100) : 8}%` }}
                />
              ))}
            </div>
          </div>
        </div>

        {latest && (
          <div className="flex flex-wrap gap-2">
            <Link
              href={traceHref(latest.traceId, latest.spanId)}
              className="h-9 px-4 grid place-items-center rounded-md bg-accent text-on-accent font-medium hover:opacity-90"
            >
              Open the latest run at the failing step →
            </Link>
            <Link
              href={`${traceHref(latest.traceId, latest.spanId)}&why=1`}
              className="h-9 px-4 grid place-items-center rounded-md border border-line bg-surface hover:bg-raised font-medium"
            >
              Why did this fail?
            </Link>
            <Link
              href={`/replays/new?issue=${issue.id}`}
              className="h-9 px-4 grid place-items-center rounded-md border border-line bg-surface hover:bg-raised font-medium"
              title="Replay this issue's runs with an edited prompt"
            >
              ↻ Replay runs with a fix
            </Link>
          </div>
        )}

        <section className="flex flex-col gap-2">
          <h2 className="text-[12px] uppercase tracking-wider text-faint">Recent runs</h2>
          <ul className="border border-line rounded-lg divide-y divide-line bg-surface">
            {traces.map((t) => (
              <li key={t.traceId}>
                <Link
                  href={traceHref(t.traceId, t.spanId)}
                  className="flex items-center gap-3 px-4 py-2 hover:bg-raised"
                >
                  <span className="font-mono text-[12px] truncate">{t.traceId}</span>
                  <span className="ml-auto text-muted text-[12px] whitespace-nowrap">
                    {fmtAgo(t.seenAt, now)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="bg-surface px-4 py-3 flex flex-col gap-0.5">
      <span className="text-[11px] uppercase tracking-wider text-faint">{k}</span>
      <span className="text-[16px] font-semibold tabular">{v}</span>
    </div>
  );
}
