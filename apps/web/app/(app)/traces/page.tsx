import Link from "next/link";
import { activeFilterCount, parseFilters, tracesHref } from "@/lib/filters";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens, previewInput } from "@/lib/format";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { FilterBar } from "./filter-bar";
import { ListKeys } from "./list-keys";

export const dynamic = "force-dynamic";

export default async function TracesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const cursor = typeof params.cursor === "string" ? params.cursor : undefined;
  const filters = parseFilters(params);
  const { project } = await requireContext();
  const [{ traces, nextCursor }, facets] = await Promise.all([
    store.listTraces(project.projectId, { limit: 50, cursor, filters: filters.db }),
    store.getTraceFacets(project.projectId),
  ]);
  const filtered = activeFilterCount(filters.url) > 0;
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Traces</h1>
        <span className="text-faint tabular">
          {traces.length}
          {nextCursor ? "+" : ""}
          {filtered ? " matching" : ""}
        </span>
        {cursor && (
          <Link href={tracesHref(filters.url)} className="text-accent hover:underline">
            ← Newest
          </Link>
        )}
        <span className="ml-auto text-faint text-xs">Updates every 5 s</span>
      </div>
      <FilterBar filters={filters.url} facets={facets} />

      {traces.length === 0 ? (
        filtered ? (
          <div className="flex-1 grid place-items-center p-8 text-center">
            <div className="flex flex-col gap-2 items-center">
              <h2 className="text-[15px] font-semibold">No traces match these filters</h2>
              <Link href="/traces" className="text-accent hover:underline">
                Clear filters
              </Link>
            </div>
          </div>
        ) : (
          <EmptyState />
        )
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2 w-6" aria-label="Status" />
                <th className="font-medium py-2 pr-4">Trace</th>
                <th className="font-medium py-2 pr-4">Input</th>
                <th className="font-medium py-2 pr-4 text-right">Spans</th>
                <th className="font-medium py-2 pr-4 text-right">Duration</th>
                <th className="font-medium py-2 pr-4 text-right">Tokens</th>
                <th className="font-medium py-2 pr-4 text-right">Cost</th>
                <th className="font-medium py-2 pr-4 text-right">Started</th>
              </tr>
            </thead>
            <tbody>
              {traces.map((t) => (
                <tr
                  key={t.traceId}
                  data-row
                  data-href={`/traces/${t.traceId}`}
                  className="group relative border-t border-line hover:bg-raised data-[active=true]:bg-accent-soft cursor-pointer"
                >
                  <td className="px-4 py-2">
                    <span
                      className={`block size-2 rounded-full ${t.status === "error" ? "bg-error" : "bg-ok"}`}
                      title={t.status === "error" ? "Has errors" : "OK"}
                    />
                  </td>
                  <td className="py-2 pr-4 whitespace-nowrap">
                    <Link
                      href={`/traces/${t.traceId}`}
                      // The link's ::after covers the whole row, so any click opens the trace.
                      className="font-medium group-hover:text-accent after:absolute after:inset-0"
                      prefetch={false}
                    >
                      {t.name ?? "(unnamed)"}
                    </Link>
                    {t.tags?.map((tag) => (
                      <span key={tag} className="ml-2 text-[11px] text-faint font-mono">
                        {tag}
                      </span>
                    ))}
                  </td>
                  <td className="py-2 pr-4 text-muted max-w-[420px] truncate">
                    {previewInput(t.input)}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular text-muted">
                    {t.spanCount}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular">
                    {fmtDuration(t.durationMs)}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular text-muted">
                    {fmtTokens(t.totalTokens)}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular">{fmtCost(t.costUsd)}</td>
                  <td
                    className="py-2 pr-4 text-right text-muted whitespace-nowrap"
                    title={t.startTime?.toISOString()}
                  >
                    {fmtAgo(t.startTime, now)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {nextCursor && (
            <div className="p-4">
              <Link
                href={tracesHref(filters.url, nextCursor)}
                className="text-accent hover:underline"
              >
                Older traces →
              </Link>
            </div>
          )}
        </div>
      )}
      <ListKeys autoRefresh={!cursor} />
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex-1 grid place-items-center p-8">
      <div className="max-w-md flex flex-col gap-3">
        <h2 className="text-[15px] font-semibold">No traces in this project yet</h2>
        <ol className="text-muted flex flex-col gap-1.5 list-decimal pl-5">
          <li>
            <Link href="/settings" className="text-accent hover:underline">
              Create an API key
            </Link>{" "}
            in Settings.
          </li>
          <li>
            Add it to your agent as AGENTSCOPE_API_KEY and wrap your Claude client (Settings shows
            the code).
          </li>
          <li>Run your agent. Traces appear here within a few seconds.</li>
        </ol>
      </div>
    </div>
  );
}
