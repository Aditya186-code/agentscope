import {
  getExplanation,
  getIssue,
  ISSUE_KINDS,
  issueDailyCounts,
  listFixes,
  listIssueTraces,
} from "@agentscope/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, buttonClass, NONE } from "@/components/ui";
import { fmtAgo, fmtCost, fmtDuration, previewInput } from "@/lib/format";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { testSuggestedFixAction } from "../../actions";
import { FixList } from "../fixes";
import { IssueRowActions } from "../issue-actions";
import { KIND_TONE, Trend } from "../parts";

export const dynamic = "force-dynamic";

const traceHref = (traceId: string, spanId: string) =>
  `/traces/${encodeURIComponent(traceId)}?span=${encodeURIComponent(spanId)}`;

/** The parts of a saved "Why did this fail?" result this page shows. */
type Why = {
  summary?: string;
  cause?: string;
  culpritSpanId?: string;
  confidence?: string;
  fix?: { description?: string; system?: string; model?: string };
};

export default async function IssuePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { project } = await requireContext();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // One round trip: the per-issue queries run alongside the (project-scoped) lookup and
  // are discarded if the issue isn't in this project.
  const [issue, seen, days, fixes] = await Promise.all([
    getIssue(db, project.projectId, id),
    listIssueTraces(db, id, 50),
    issueDailyCounts(db, id, 14),
    listFixes(db, project.projectId, { issueId: id }),
  ]);
  if (!issue) notFound();
  const latest = seen[0];
  const [runs, explained] = await Promise.all([
    seen.length
      ? store
          .listTraces(project.projectId, {
            limit: 50,
            filters: { traceIds: seen.map((s) => s.traceId) },
          })
          .then((r) => r.traces)
      : [],
    latest ? getExplanation(db, project.projectId, latest.traceId) : null,
  ]);
  const why = explained?.status === "done" ? (explained.result as Why | null) : null;
  const spanOf = new Map(seen.map((s) => [s.traceId, s.spanId]));
  const kind = ISSUE_KINDS[issue.kind];
  const now = Date.now();
  const last14 = days.reduce((a, d) => a + d.n, 0);
  const testable = Boolean(why?.fix?.system || why?.fix?.model);
  const testN = Math.min(20, seen.length);

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[1040px] mx-auto px-6 py-6 flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <Link href="/issues" className="text-muted hover:text-fg text-xs w-fit">
            ← Issues
          </Link>
          <div className="flex items-start gap-3 flex-wrap">
            <h1 className="text-lg font-semibold tracking-tight flex-1 min-w-0 break-words">
              {issue.title}
            </h1>
            <IssueRowActions id={issue.id} status={issue.status} compact={false} />
          </div>
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <Badge tone={KIND_TONE[issue.kind]}>{kind.label}</Badge>
            {issue.status !== "open" && <Badge>{issue.status}</Badge>}
            <span className="text-muted">
              agent <span className="text-fg">{issue.agent}</span>
            </span>
            {issue.culprit && (
              <span className="text-muted">
                · at step <span className="font-mono text-fg">{issue.culprit}</span>
              </span>
            )}
          </div>
          <p className="text-muted max-w-[720px]">{kind.explain}</p>
        </header>

        <div className="grid sm:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.4fr)] gap-px bg-line border border-line rounded-panel overflow-hidden">
          <Fact k="Runs" v={String(issue.count)} />
          <Fact k="First seen" v={fmtAgo(issue.firstSeen, now)} />
          <Fact k="Last seen" v={fmtAgo(issue.lastSeen, now)} />
          <div className="bg-surface px-4 py-3 flex flex-col gap-1.5">
            <span className="text-2xs uppercase tracking-wider text-faint">
              Last 14 days · {last14}
            </span>
            <Trend days={days} tone={KIND_TONE[issue.kind]} />
          </div>
        </div>

        {latest && (
          <section className="rounded-panel border border-line bg-surface">
            <div className="px-4 py-3 flex items-center gap-2 flex-wrap border-b border-line">
              <h2 className="font-semibold">What went wrong</h2>
              {why?.confidence && (
                <Badge tone={why.confidence === "high" ? "ok" : "neutral"}>
                  {why.confidence} confidence
                </Badge>
              )}
              <span className="ml-auto flex gap-2 flex-wrap">
                <Link
                  href={`${traceHref(latest.traceId, latest.spanId)}&why=1`}
                  className={buttonClass(why ? "secondary" : "primary")}
                >
                  {why ? "Full explanation" : "Why did this fail?"}
                </Link>
                <Link
                  href={traceHref(latest.traceId, latest.spanId)}
                  className={buttonClass(why && !testable ? "primary" : "secondary")}
                >
                  Open the latest run at the failing step →
                </Link>
                {testable && (
                  <form action={testSuggestedFixAction}>
                    <input type="hidden" name="issueId" value={issue.id} />
                    <input type="hidden" name="n" value={testN} />
                    <button
                      type="submit"
                      className={buttonClass("primary")}
                      title="Replay this issue's runs with the suggested fix and see which it fixes"
                    >
                      ↻ Test this fix on {testN} run{testN === 1 ? "" : "s"}
                    </button>
                  </form>
                )}
                <Link
                  href={`/replays/new?issue=${issue.id}`}
                  className={buttonClass("secondary")}
                  title="Replay this issue's runs with an edited prompt"
                >
                  ↻ {testable ? "Edit the fix and replay" : "Replay runs with a fix"}
                </Link>
              </span>
            </div>
            {why ? (
              <ol className="px-4 py-3 flex flex-col gap-2.5 text-sm">
                {why.summary && <Step n={1} label="What happened" text={why.summary} />}
                {why.cause && (
                  <Step
                    n={2}
                    label="Likely culprit"
                    text={why.cause}
                    href={
                      why.culpritSpanId ? traceHref(latest.traceId, why.culpritSpanId) : undefined
                    }
                  />
                )}
                {why.fix?.description && (
                  <Step n={3} label="Suggested fix" text={why.fix.description} />
                )}
              </ol>
            ) : (
              <p className="px-4 py-3 text-muted">
                Ask Claude to read the latest run: you get the step that caused it (not just where
                it surfaced), why, and a fix you can replay on these runs.
              </p>
            )}
          </section>
        )}

        {fixes.length > 0 && (
          <section id="fixes" className="rounded-panel border border-line bg-surface scroll-mt-4">
            <div className="px-4 py-3 border-b border-line flex items-center gap-2">
              <h2 className="font-semibold">Fixes</h2>
              <span className="text-xs text-muted">
                proven on replays of this issue&apos;s runs
              </span>
              <Link href="/issues/fixes" className="ml-auto text-xs text-accent hover:underline">
                All fixes →
              </Link>
            </div>
            <FixList fixes={fixes} />
          </section>
        )}

        <section className="flex flex-col gap-2">
          <h2 className="text-2xs uppercase tracking-wider text-faint">
            Recent runs{seen.length ? ` · ${seen.length}` : ""}
          </h2>
          <div className="border border-line rounded-panel bg-surface overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                  <th className="font-medium pl-4 pr-3 py-2 w-[88px]">Status</th>
                  <th className="font-medium pr-4 py-2">Input</th>
                  <th className="font-medium pr-4 py-2 w-[120px]">User</th>
                  <th className="font-medium pr-4 py-2 w-[84px] text-right">Duration</th>
                  <th className="font-medium pr-4 py-2 w-[84px] text-right">Cost</th>
                  <th className="font-medium pr-4 py-2 w-[96px] text-right">When</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((t) => (
                  <tr
                    key={t.traceId}
                    className="group relative border-t border-line hover:bg-raised"
                  >
                    <td className="pl-4 pr-3 py-2 text-xs whitespace-nowrap">
                      {t.status === "error" ? (
                        <span className="text-error font-medium">✕ Failed</span>
                      ) : (
                        <span className="text-muted">✓ OK</span>
                      )}
                    </td>
                    <td className="pr-4 py-2 max-w-0 truncate">
                      <Link
                        href={traceHref(t.traceId, spanOf.get(t.traceId) ?? t.rootSpanId)}
                        className="group-hover:text-accent after:absolute after:inset-0"
                        prefetch={false}
                      >
                        {previewInput(t.input) || t.name || t.traceId}
                      </Link>
                    </td>
                    <td className="pr-4 py-2 font-mono text-xs text-muted truncate">
                      {t.userId ?? NONE}
                    </td>
                    <td className="pr-4 py-2 text-right font-mono tabular">
                      {fmtDuration(t.durationMs)}
                    </td>
                    <td className="pr-4 py-2 text-right font-mono tabular">{fmtCost(t.costUsd)}</td>
                    <td
                      className="pr-4 py-2 text-right text-muted whitespace-nowrap"
                      title={t.startTime?.toISOString()}
                    >
                      {fmtAgo(t.startTime, now)}
                    </td>
                  </tr>
                ))}
                {runs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-muted">
                      The runs behind this issue have been deleted (retention or a data request).
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="bg-surface px-4 py-3 flex flex-col gap-0.5">
      <span className="text-2xs uppercase tracking-wider text-faint">{k}</span>
      <span className="text-md font-semibold tabular">{v}</span>
    </div>
  );
}

function Step({ n, label, text, href }: { n: number; label: string; text: string; href?: string }) {
  return (
    <li className="flex gap-3">
      <span className="shrink-0 size-5 grid place-items-center rounded-full bg-raised text-2xs font-semibold text-muted">
        {n}
      </span>
      <span className="min-w-0">
        <span className="block text-2xs uppercase tracking-wider text-faint">{label}</span>
        <span className="block">{text}</span>
        {href && (
          <Link href={href} className="text-xs text-accent hover:underline">
            Go to that step →
          </Link>
        )}
      </span>
    </li>
  );
}
