import Link from "next/link";
import { notFound } from "next/navigation";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { frustration, messageText } from "@/lib/sessions";

export const dynamic = "force-dynamic";

/** Turns shown in full; older ones in very long sessions are skipped (linked from the list). */
const MAX_TURNS = 100;

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const sessionId = decodeURIComponent(raw);
  const { project } = await requireContext();
  const pid = project.projectId;

  const page = await store.listTraces(pid, { filters: { sessionId }, limit: MAX_TURNS });
  if (page.traces.length === 0) notFound();
  const traces = [...page.traces].reverse(); // oldest first
  // Every turn's root span (with payloads) in one query.
  const rootRows = await store.getSpans(
    pid,
    traces.map((t) => ({ traceId: t.traceId, spanId: t.rootSpanId })),
  );
  const byTrace = new Map(rootRows.map((r) => [r.traceId, r]));
  const roots = traces.map((t) => byTrace.get(t.traceId));

  let prevAsk = "";
  const turns = traces.map((t, i) => {
    const ask = messageText(roots[i]?.input ?? t.input);
    const answer = messageText(roots[i]?.output);
    const flag = i > 0 ? frustration(ask, prevAsk) : null;
    prevAsk = ask;
    return { t, ask, answer, flag };
  });

  const cost = traces.reduce((s, t) => s + (t.costUsd ?? 0), 0);
  const tokens = traces.reduce((s, t) => s + t.totalTokens, 0);
  const errors = traces.filter((t) => t.status === "error").length;
  const flagged = turns.filter((x) => x.flag).length;
  const userId = traces.find((t) => t.userId)?.userId;
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line text-[12px] min-w-0">
        <Link href="/sessions" className="text-muted hover:text-fg text-[13px]">
          Sessions
        </Link>
        <span className="text-faint">/</span>
        <h1 className="font-mono text-[13px] truncate" title={sessionId}>
          {sessionId}
        </h1>
        <span className="text-muted">
          {traces.length} turn{traces.length === 1 ? "" : "s"}
          {page.nextCursor ? ` (latest ${MAX_TURNS})` : ""}
        </span>
        {errors > 0 && <span className="text-error">{errors} failed</span>}
        {flagged > 0 && (
          <span className="text-warn" title="Turns where the user pushed back or asked again">
            {flagged} frustrated
          </span>
        )}
        <span className="text-muted font-mono tabular">{fmtTokens(tokens)} tok</span>
        <span className="font-mono tabular">{fmtCost(cost)}</span>
        {userId && <span className="text-muted truncate">user {userId}</span>}
        <Link
          href={`/traces?session=${encodeURIComponent(sessionId)}`}
          className="ml-auto text-muted hover:text-fg whitespace-nowrap"
        >
          As trace list
        </Link>
      </div>

      <ol className="flex-1 overflow-auto px-4 py-4 flex flex-col gap-4 max-w-[920px] w-full mx-auto">
        {turns.map(({ t, ask, answer, flag }, i) => (
          <li key={t.traceId} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-[11px] text-faint">
              <span className="tabular">#{i + 1}</span>
              <span>{fmtAgo(t.startTime, now)}</span>
              {flag && (
                <span
                  className="px-1.5 rounded-full border border-warn text-warn"
                  title="The user seems unhappy with the previous answer"
                >
                  {flag}
                </span>
              )}
              <Link
                href={`/traces/${t.traceId}`}
                prefetch={false}
                className="ml-auto hover:text-accent font-mono"
              >
                {t.name ?? "trace"} · {fmtDuration(t.durationMs)} · {fmtCost(t.costUsd)} →
              </Link>
            </div>
            <div
              className={`self-end max-w-[80%] rounded-lg px-3 py-2 whitespace-pre-wrap break-words bg-accent-soft ${flag ? "ring-1 ring-warn" : ""}`}
            >
              {ask || <span className="text-faint">(no input)</span>}
            </div>
            <div
              className={`self-start max-w-[80%] rounded-lg px-3 py-2 whitespace-pre-wrap break-words border ${t.status === "error" ? "border-error" : "border-line bg-surface"}`}
            >
              {t.status === "error" && !answer ? (
                <Link href={`/traces/${t.traceId}?why=1`} className="text-error hover:underline">
                  This turn failed. Why?
                </Link>
              ) : (
                clip(answer) || <span className="text-faint">(no output)</span>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function clip(s: string, max = 4000) {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
