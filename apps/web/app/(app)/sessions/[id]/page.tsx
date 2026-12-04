import { onlineScoresForTraces } from "@agentscope/db";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, buttonClass, NONE } from "@/components/ui";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import {
  frustration,
  messageText,
  parseSessionOrder,
  parseSessionView,
  SESSION_ORDER_COOKIE,
  SESSION_VIEW_COOKIE,
} from "@/lib/sessions";
import { setSessionPrefAction } from "../../actions";

export const dynamic = "force-dynamic";

/** Turns shown in full; older ones in very long sessions are skipped (linked from the list). */
const MAX_TURNS = 100;

type Score = { rule: string; score: number };

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const sessionId = decodeURIComponent(raw);
  const [{ project }, jar] = await Promise.all([requireContext(), cookies()]);
  const pid = project.projectId;
  const view = parseSessionView(jar.get(SESSION_VIEW_COOKIE)?.value);
  const order = parseSessionOrder(jar.get(SESSION_ORDER_COOKIE)?.value);

  const page = await store.listTraces(pid, { filters: { sessionId }, limit: MAX_TURNS });
  if (page.traces.length === 0) notFound();
  const traces = [...page.traces].reverse(); // oldest first
  // Every turn's root span (with payloads) and its scores, in two queries.
  const [rootRows, scores] = await Promise.all([
    store.getSpans(
      pid,
      traces.map((t) => ({ traceId: t.traceId, spanId: t.rootSpanId })),
    ),
    onlineScoresForTraces(
      db,
      pid,
      traces.map((t) => t.traceId),
    ),
  ]);
  const byTrace = new Map(rootRows.map((r) => [r.traceId, r]));

  let prevAsk = "";
  const turns = traces.map((t, i) => {
    const root = byTrace.get(t.traceId);
    const ask = messageText(root?.input ?? t.input);
    const answer = messageText(root?.output);
    const flag = i > 0 ? frustration(ask, prevAsk) : null;
    prevAsk = ask;
    return { n: i + 1, t, ask, answer, flag, scores: scores.get(t.traceId) ?? [] };
  });
  if (order === "newest") turns.reverse();

  const cost = traces.reduce((s, t) => s + (t.costUsd ?? 0), 0);
  const tokens = traces.reduce((s, t) => s + t.totalTokens, 0);
  const errors = traces.filter((t) => t.status === "error").length;
  const flagged = turns.filter((x) => x.flag).length;
  const userId = traces.find((t) => t.userId)?.userId;
  const first = traces[0]?.startTime;
  const lastT = traces.at(-1);
  const end =
    lastT?.startTime && lastT.durationMs != null
      ? new Date(lastT.startTime.getTime() + lastT.durationMs)
      : lastT?.startTime;
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <header className="border-b border-line bg-surface px-6 pt-4 pb-3 flex flex-col gap-2">
        <div className="flex items-center gap-2 text-xs text-muted min-w-0">
          <Link href="/sessions" className="hover:text-fg">
            Sessions
          </Link>
          <span className="text-faint">/</span>
          <h1 className="font-mono text-fg truncate" title={sessionId}>
            {sessionId}
          </h1>
        </div>
        <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-sm">
          <Fact
            k="Turns"
            v={`${traces.length}${page.nextCursor ? ` (latest ${MAX_TURNS})` : ""}`}
          />
          {errors > 0 && <Badge tone="error">{errors} failed</Badge>}
          {flagged > 0 && (
            <Badge tone="warn" title="Turns where the user pushed back or asked again">
              {flagged} frustrated
            </Badge>
          )}
          <Fact k="Length" v={first && end ? fmtDuration(end.getTime() - first.getTime()) : "—"} />
          <Fact k="Tokens" v={fmtTokens(tokens)} />
          <Fact k="Cost" v={fmtCost(cost)} />
          {userId && (
            <Link
              href={`/traces?user=${encodeURIComponent(userId)}`}
              className="text-muted hover:text-accent"
              title="All runs by this user"
            >
              user <span className="font-mono text-fg">{userId}</span>
            </Link>
          )}
          <span className="ml-auto flex items-center gap-2">
            <form action={setSessionPrefAction} className="flex gap-2">
              <Toggle
                name="view"
                label="View"
                value={view}
                options={[
                  ["chat", "Chat"],
                  ["list", "List"],
                ]}
              />
              <Toggle
                name="order"
                label="Order"
                value={order}
                options={[
                  ["oldest", "Oldest first"],
                  ["newest", "Newest first"],
                ]}
              />
            </form>
            <Link
              href={`/traces?session=${encodeURIComponent(sessionId)}`}
              className={buttonClass("secondary", "sm")}
            >
              As trace list
            </Link>
          </span>
        </div>
      </header>

      {view === "list" ? (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[52px]" />
              <col className="w-[96px]" />
              <col />
              <col />
              <col className="w-[150px]" />
              <col className="w-[84px]" />
              <col className="w-[84px]" />
              <col className="w-[92px]" />
            </colgroup>
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                <th className="font-medium pl-6 py-2">#</th>
                <th className="font-medium pr-3 py-2">Status</th>
                <th className="font-medium pr-4 py-2">User said</th>
                <th className="font-medium pr-4 py-2">Agent answered</th>
                <th className="font-medium pr-4 py-2">Scores</th>
                <th className="font-medium pr-4 py-2 text-right">Latency</th>
                <th className="font-medium pr-4 py-2 text-right">Cost</th>
                <th className="font-medium pr-6 py-2 text-right">When</th>
              </tr>
            </thead>
            <tbody>
              {turns.map(({ n, t, ask, answer, flag, scores }) => (
                <tr key={t.traceId} className="group relative border-t border-line hover:bg-raised">
                  <td className="pl-6 py-2 text-faint tabular">{n}</td>
                  <td className="pr-3 py-2 text-xs whitespace-nowrap">
                    {t.status === "error" ? (
                      <span className="text-error font-medium">✕ Failed</span>
                    ) : flag ? (
                      <span className="text-warn font-medium" title={flag}>
                        ! {flag}
                      </span>
                    ) : (
                      <span className="text-muted">✓ OK</span>
                    )}
                  </td>
                  <td className="pr-4 py-2 truncate">
                    <Link
                      href={`/traces/${t.traceId}`}
                      prefetch={false}
                      className="group-hover:text-accent after:absolute after:inset-0"
                      title={ask}
                    >
                      {ask || <span className="text-faint">(no input)</span>}
                    </Link>
                  </td>
                  <td className="pr-4 py-2 truncate text-muted" title={answer}>
                    {answer || NONE}
                  </td>
                  <td className="pr-4 py-2">
                    <Scores scores={scores} />
                  </td>
                  <td className="pr-4 py-2 text-right font-mono tabular">
                    {fmtDuration(t.durationMs)}
                  </td>
                  <td className="pr-4 py-2 text-right font-mono tabular">{fmtCost(t.costUsd)}</td>
                  <td
                    className="pr-6 py-2 text-right text-muted whitespace-nowrap"
                    title={t.startTime?.toISOString()}
                  >
                    {fmtAgo(t.startTime, now)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ol className="flex-1 overflow-auto px-6 py-5 flex flex-col gap-5 max-w-[920px] w-full mx-auto">
          {turns.map(({ n, t, ask, answer, flag, scores }) => (
            <li key={t.traceId} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-2xs text-faint">
                <span className="tabular font-medium text-muted">#{n}</span>
                <span title={t.startTime?.toISOString()}>{fmtAgo(t.startTime, now)}</span>
                {flag && (
                  <Badge tone="warn" title="The user seems unhappy with the previous answer">
                    {flag}
                  </Badge>
                )}
                <Scores scores={scores} />
                <Link
                  href={`/traces/${t.traceId}`}
                  prefetch={false}
                  className="ml-auto flex items-center gap-2 hover:text-accent tabular"
                  title="Open this turn's run"
                >
                  <span>{fmtDuration(t.durationMs)}</span>
                  <span>{fmtCost(t.costUsd)}</span>
                  <span className="font-mono">{t.name ?? "run"} →</span>
                </Link>
              </div>
              <div
                className={`self-end max-w-[80%] rounded-panel rounded-br-sm px-3 py-2 whitespace-pre-wrap break-words bg-accent-soft ${flag ? "ring-1 ring-warn" : ""}`}
              >
                {ask || <span className="text-faint">(no input)</span>}
              </div>
              <div
                className={`self-start max-w-[80%] rounded-panel rounded-bl-sm px-3 py-2 whitespace-pre-wrap break-words border ${t.status === "error" ? "border-error/50 bg-error-soft/40" : "border-line bg-surface"}`}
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
      )}
    </div>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <span className="text-muted">
      {k} <span className="text-fg font-medium tabular">{v}</span>
    </span>
  );
}

function Toggle({
  name,
  label,
  value,
  options,
}: {
  name: string;
  label: string;
  value: string;
  options: [string, string][];
}) {
  return (
    <fieldset className="inline-flex p-0.5 rounded-control bg-raised border border-line">
      <legend className="sr-only">{label}</legend>
      {options.map(([v, l]) => (
        <button
          key={v}
          type="submit"
          name={name}
          value={v}
          aria-pressed={v === value}
          className="h-6 px-2 rounded-[5px] text-xs font-medium text-muted hover:text-fg aria-pressed:bg-surface aria-pressed:text-fg aria-pressed:shadow-panel"
        >
          {l}
        </button>
      ))}
    </fieldset>
  );
}

function Scores({ scores }: { scores: Score[] }) {
  if (scores.length === 0) return null;
  return (
    <span className="inline-flex gap-1 flex-wrap">
      {scores.map((s) => (
        <Badge
          key={s.rule}
          tone={s.score >= 0.7 ? "ok" : s.score >= 0.4 ? "warn" : "error"}
          title={`Online score: ${s.rule}`}
        >
          {s.rule} {Math.round(s.score * 100)}%
        </Badge>
      ))}
    </span>
  );
}

function clip(s: string, max = 4000) {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
