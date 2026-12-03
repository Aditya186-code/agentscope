import { traceQuality } from "@agentscope/db";
import Link from "next/link";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { systemText, toolNames } from "@/lib/prompts";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";

export const dynamic = "force-dynamic";

const RANGES = { "7d": 7, "30d": 30, "90d": 90 } as const;
type Range = keyof typeof RANGES;
const pct = (n: number) => `${Math.round(n * 100)}%`;

export default async function PromptsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: raw } = await searchParams;
  const range: Range = raw && raw in RANGES ? (raw as Range) : "30d";
  const { project } = await requireContext();
  const pid = project.projectId;
  const versions = await store.listPromptVersions(pid, {
    since: new Date(Date.now() - RANGES[range] * 86_400_000),
    limit: 30,
  });
  // Prompt text (latest call, all versions in one query) + quality per version.
  const samples = store.getSpans(
    pid,
    versions.map((v) => ({ traceId: v.sampleTraceId, spanId: v.sampleSpanId })),
  );
  const details = await Promise.all(
    versions.map(async (v) => {
      const traceIds = await store.promptVersionTraceIds(pid, v.version, 500);
      const [q, spans] = await Promise.all([traceQuality(db, pid, traceIds), samples]);
      const span = spans.find((s) => s.id === v.sampleSpanId && s.traceId === v.sampleTraceId);
      return { system: systemText(span?.input), tools: toolNames(span?.input), ...q };
    }),
  );
  // Oldest first gets v1 (numbering within the selected range).
  const order = [...versions]
    .map((v, i) => ({ i, t: v.firstSeen?.getTime() ?? 0 }))
    .sort((a, b) => a.t - b.t);
  const label = new Map(order.map((o, n) => [o.i, `v${n + 1}`]));
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Prompts</h1>
        <nav className="flex gap-1 ml-2" aria-label="Time range">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <Link
              key={r}
              href={r === "30d" ? "/prompts" : `/prompts?range=${r}`}
              aria-current={r === range ? "page" : undefined}
              className={`px-2 py-0.5 rounded-md text-[12px] ${r === range ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
            >
              {r}
            </Link>
          ))}
        </nav>
        <span className="text-faint tabular">{versions.length}</span>
        <span className="ml-auto text-faint text-xs hidden lg:inline">
          A version = the system prompt + tools of an LLM call, detected automatically
        </span>
        <Link href="/replays" className="text-[12px] text-muted hover:text-fg ml-2 lg:ml-0">
          Batch replays
        </Link>
      </div>

      {versions.length === 0 ? (
        <div className="flex-1 grid place-items-center p-8">
          <div className="max-w-lg flex flex-col gap-3 text-muted">
            <h2 className="text-[15px] font-semibold text-fg">No prompt versions yet</h2>
            <p>
              Every LLM call recorded by <code className="font-mono">wrapAnthropic</code>,{" "}
              <code className="font-mono">wrapOpenAI</code> or OpenTelemetry is tagged with a hash
              of its system prompt and tools. Change the prompt and a new version shows up here,
              with its error rate, latency, cost and scores next to the old one.
            </p>
            <p className="text-[12px]">
              To name a version yourself, set the span attribute{" "}
              <code className="font-mono">prompt.version</code> (e.g.{" "}
              <code className="font-mono">support-v12</code>).
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[900px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2">Version</th>
                <th className="font-medium py-2 pr-4 text-right">Calls</th>
                <th className="font-medium py-2 pr-4 text-right">Errors</th>
                <th className="font-medium py-2 pr-4 text-right">Avg latency</th>
                <th className="font-medium py-2 pr-4 text-right">Cost / call</th>
                <th className="font-medium py-2 pr-4 text-right">Score</th>
                <th className="font-medium py-2 pr-4 text-right">Runs w/ issues</th>
                <th className="font-medium py-2 pr-4 text-right">Last used</th>
              </tr>
            </thead>
            <tbody>
              {versions.map((v, i) => {
                const d = details[i];
                const errRate = v.calls ? v.errors / v.calls : 0;
                const issueRate = v.traces && d ? d.issueRuns / v.traces : 0;
                return (
                  <tr key={v.version} className="border-t border-line align-top">
                    <td className="px-4 py-2.5 max-w-[520px]">
                      <details className="group">
                        <summary className="cursor-pointer list-none flex flex-col gap-0.5">
                          <span className="flex items-center gap-2">
                            <span className="font-medium">{label.get(i)}</span>
                            <span className="font-mono text-[11px] text-faint">{v.version}</span>
                            {v.model && <span className="text-[11px] text-muted">{v.model}</span>}
                            <Link
                              href={`/traces?prompt=${encodeURIComponent(v.version)}`}
                              className="text-[11px] text-accent hover:underline ml-auto"
                            >
                              {v.traces} runs →
                            </Link>
                            <Link
                              href={`/replays/new?prompt=${encodeURIComponent(v.version)}`}
                              className="text-[11px] text-accent hover:underline"
                              title="Edit this prompt and replay recent runs with it"
                            >
                              ↻ Try an edit
                            </Link>
                          </span>
                          <span className="text-muted text-[12px] truncate group-open:hidden">
                            {d?.system || "(no system prompt)"}
                          </span>
                        </summary>
                        <pre className="mt-2 rounded-md bg-raised px-3 py-2 text-[12px] whitespace-pre-wrap break-words max-h-[320px] overflow-auto">
                          {d?.system || "(no system prompt)"}
                        </pre>
                        {d && d.tools.length > 0 && (
                          <p className="mt-1 text-[11px] text-muted">
                            Tools: <span className="font-mono">{d.tools.join(", ")}</span>
                          </p>
                        )}
                      </details>
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular">{v.calls}</td>
                    <td
                      className={`py-2.5 pr-4 text-right font-mono tabular ${errRate > 0 ? "text-error" : "text-faint"}`}
                    >
                      {pct(errRate)}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular">
                      {fmtDuration(v.avgMs)}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular">
                      {fmtCost(v.calls ? v.costUsd / v.calls : 0)}
                      <div className="text-[11px] text-faint">
                        {fmtTokens(v.calls ? Math.round(v.tokens / v.calls) : 0)} tok
                      </div>
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular">
                      {d?.avgScore == null ? (
                        <span className="text-faint" title="Add an online scoring rule in Settings">
                          —
                        </span>
                      ) : (
                        <span className={d.avgScore < 0.5 ? "text-error" : ""}>
                          {pct(d.avgScore)}
                          <div className="text-[11px] text-faint">{d.scored} scored</div>
                        </span>
                      )}
                    </td>
                    <td
                      className={`py-2.5 pr-4 text-right font-mono tabular ${issueRate > 0 ? "text-warn" : "text-faint"}`}
                    >
                      {pct(issueRate)}
                    </td>
                    <td className="py-2.5 pr-4 text-right text-muted whitespace-nowrap">
                      {fmtAgo(v.lastSeen, now)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
