import {
  fixForBatch,
  getIssue,
  getReplayBatch,
  proposeFix,
  setReplayVerdict,
} from "@agentscope/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui";
import { tally, VERDICTS, type Verdict, verdictOf } from "@/lib/batch-replay";
import { responseText } from "@/lib/compare";
import { fmtAgo } from "@/lib/format";
import { systemText } from "@/lib/prompts";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { shipFixAction } from "../../actions";
import { AutoRefresh } from "../../auto-refresh";
import { PromptDiff } from "../../issues/fixes";

export const dynamic = "force-dynamic";

const TONE: Record<Verdict, string> = {
  fixed: "text-ok border-ok",
  broke: "text-error border-error",
  changed: "text-warn border-warn",
  same: "text-muted border-line",
  diverged: "text-muted border-line",
  error: "text-error border-error",
  pending: "text-faint border-line",
};

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { project } = await requireContext();
  const pid = project.projectId;
  const batch = await getReplayBatch(db, pid, id);
  if (!batch) notFound();

  // Finished items keep their saved verdict; the rest are checked now (and saved once final).
  const rows = await Promise.all(
    batch.items.map(async (it) => {
      if (it.verdict) return { it, verdict: it.verdict as Verdict, detail: it.detail };
      const root = await store.getSpan(pid, it.replayTraceId, `${it.replayTraceId}-root`);
      if (!root?.endTime) return { it, verdict: "pending" as Verdict, detail: null };
      const orig = await store.getTrace(pid, it.originalTraceId);
      const origRoot = orig.find((s) => !s.parentId);
      const lastLlm = orig
        .filter((s) => s.type === "llm")
        .sort((a, b) => (b.startTime?.getTime() ?? 0) - (a.startTime?.getTime() ?? 0))[0];
      const v = verdictOf({
        outcome: (root.output ?? {}) as { status?: string; reason?: string; output?: string },
        originalFailed: origRoot?.status === "error" || orig.some((s) => s.status === "error"),
        originalFinal: lastLlm ? responseText(lastLlm.output) : "",
      });
      if (v.verdict !== "pending")
        await setReplayVerdict(db, batch.id, it.replayTraceId, v.verdict, v.detail);
      return { it, verdict: v.verdict, detail: v.detail };
    }),
  );
  const counts = tally(rows.map((r) => r.verdict));
  const pending = rows.some((r) => r.verdict === "pending");
  const n = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
  const issueId = batch.source.startsWith("issue:") ? batch.source.slice(6) : null;
  const proposal = issueId
    ? proposeFix({ fixed: n("fixed"), broke: n("broke"), pending: n("pending") })
    : null;
  const [issue, shipped, step] = await Promise.all([
    issueId ? getIssue(db, pid, issueId) : null,
    issueId ? fixForBatch(db, pid, batch.id) : null,
    proposal?.ok && batch.items[0]
      ? store.getSpan(pid, batch.items[0].originalTraceId, batch.items[0].spanId)
      : null,
  ]);
  const rawModel = (step?.input as { model?: unknown } | undefined)?.model;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line min-w-0">
        <Link href="/replays" className="text-muted hover:text-fg text-[13px]">
          Batch replays
        </Link>
        <span className="text-faint">/</span>
        <h1 className="font-semibold text-[14px] truncate">{batch.name}</h1>
        <span className="text-faint text-[12px] whitespace-nowrap">{fmtAgo(batch.createdAt)}</span>
        {pending && (
          <span className="ml-auto flex items-center gap-2 text-[12px] text-muted">
            <span className="size-2 rounded-full bg-accent animate-pulse" /> Replaying…
          </span>
        )}
      </div>
      <div className="flex-1 overflow-auto">
        <div className="max-w-[1100px] mx-auto px-4 py-4 flex flex-col gap-4">
          <section className="flex flex-wrap gap-2" aria-label="Summary">
            {counts.map((c) => (
              <span
                key={c.verdict}
                title={c.verdict === "pending" ? "Still running" : VERDICTS[c.verdict].explain}
                className={`px-3 py-1.5 rounded-lg border bg-surface flex items-baseline gap-2 ${TONE[c.verdict]}`}
              >
                <span className="text-[18px] font-semibold tabular">{c.count}</span>
                <span className="text-[12px]">
                  {c.verdict === "pending" ? "running" : VERDICTS[c.verdict].label.toLowerCase()}
                </span>
              </span>
            ))}
          </section>
          {issue && proposal && !pending && (
            <section
              className="rounded-panel border border-line bg-surface"
              aria-label="Ship this fix"
              data-testid="ship-panel"
            >
              <div className="px-4 py-3 border-b border-line flex items-center gap-2 flex-wrap">
                <h2 className="font-semibold">
                  {shipped ? "Shipped as a fix" : proposal.ok ? "Ship this fix" : "Not a fix yet"}
                </h2>
                <span className="text-xs text-muted">
                  for{" "}
                  <Link href={`/issues/${issue.id}`} className="text-fg hover:text-accent">
                    {issue.title}
                  </Link>
                </span>
                {shipped ? (
                  <Link
                    href={`/issues/${issue.id}#fixes`}
                    className={`${buttonClass("secondary", "sm")} ml-auto`}
                  >
                    Open the fix →
                  </Link>
                ) : (
                  proposal.ok && (
                    <form action={shipFixAction} className="ml-auto">
                      <input type="hidden" name="batchId" value={batch.id} />
                      <button type="submit" className={buttonClass("primary", "sm")}>
                        Ship this fix
                      </button>
                    </form>
                  )
                )}
              </div>
              {proposal.ok ? (
                <div className="px-4 py-3 flex flex-col gap-3 text-sm">
                  <p>
                    Fixed <span className="font-semibold text-ok tabular">{n("fixed")}</span> of{" "}
                    {rows.length} runs and broke none.
                    {!shipped &&
                      " Shipping saves the fixed runs as a regression dataset (input → the fixed answer) and records the fix, with a command that applies it in your repo with Claude Code."}
                  </p>
                  <PromptDiff
                    before={{
                      system: systemText(step?.input),
                      ...(typeof rawModel === "string" ? { model: rawModel } : {}),
                    }}
                    after={batch.edits}
                  />
                </div>
              ) : (
                <p className="px-4 py-3 text-sm text-muted">
                  {proposal.reason} Edit the prompt and{" "}
                  <Link
                    href={`/replays/new?issue=${issue.id}`}
                    className="text-accent hover:underline"
                  >
                    replay again
                  </Link>
                  .
                </p>
              )}
            </section>
          )}
          <details className="text-[12px] text-muted">
            <summary className="cursor-pointer">
              The edit{batch.edits.model ? ` (model ${batch.edits.model})` : ""}
            </summary>
            <pre className="mt-2 rounded-md bg-raised px-3 py-2 whitespace-pre-wrap break-words max-h-[240px] overflow-auto text-fg">
              {batch.edits.system}
            </pre>
          </details>
          <table className="w-full text-[13px] border border-line rounded-lg overflow-hidden bg-surface">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2">Original run</th>
                <th className="font-medium py-2 pr-4">Result</th>
                <th className="font-medium py-2 pr-4">Why</th>
                <th className="py-2 pr-4" aria-label="Compare" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ it, verdict, detail }) => (
                <tr key={it.replayTraceId} className="border-t border-line">
                  <td className="px-4 py-2 font-mono text-[12px]">
                    <Link href={`/traces/${it.originalTraceId}`} className="hover:text-accent">
                      {it.originalTraceId}
                    </Link>
                  </td>
                  <td className="py-2 pr-4">
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full border ${TONE[verdict]}`}
                    >
                      {verdict === "pending" ? "running" : VERDICTS[verdict].label}
                    </span>
                  </td>
                  <td
                    className="py-2 pr-4 text-muted text-[12px] max-w-[420px] truncate"
                    title={detail ?? ""}
                  >
                    {detail ?? (verdict === "pending" ? "" : VERDICTS[verdict].explain)}
                  </td>
                  <td className="py-2 pr-4 text-right whitespace-nowrap">
                    <Link
                      href={`/compare?a=${encodeURIComponent(it.originalTraceId)}&b=${encodeURIComponent(it.replayTraceId)}`}
                      className="text-accent hover:underline text-[12px]"
                    >
                      Compare →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {pending && <AutoRefresh ms={2000} />}
    </div>
  );
}
