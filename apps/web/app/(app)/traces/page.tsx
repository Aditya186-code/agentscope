import { listApiKeys } from "@agentscope/db";
import nextDynamic from "next/dynamic";
import Link from "next/link";
import { type EnvChoice, getEnv, toStoreEnv } from "@/lib/env";
import { activeFilterCount, parseFilters, tracesHref } from "@/lib/filters";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens, previewInput } from "@/lib/format";
import { db, store, traceFacets } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { EnvHiddenNote } from "../env-switch";
import { FilterBar } from "./filter-bar";
import { ListKeys } from "./list-keys";

// Only new projects see it, so it stays out of the list page's first-load JS.
const FirstTrace = nextDynamic(() => import("./first-trace").then((m) => m.FirstTrace));

export const dynamic = "force-dynamic";

export default async function TracesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const cursor = typeof params.cursor === "string" ? params.cursor : undefined;
  const filters = parseFilters(params);
  const [{ project }, env] = await Promise.all([requireContext(), getEnv()]);
  const [{ traces, nextCursor }, facets] = await Promise.all([
    store.listTraces(project.projectId, {
      limit: 50,
      cursor,
      filters: { ...filters.db, env: toStoreEnv(env) },
    }),
    traceFacets(project.projectId),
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
        {filters.url.from && filters.url.to && (
          <Link
            href={tracesHref({ ...filters.url, from: undefined, to: undefined })}
            title="Remove the time window"
            className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full bg-accent-soft text-accent text-xs font-medium"
          >
            {fmtWindow(Number(filters.url.from), Number(filters.url.to))}
            <span aria-hidden>×</span>
          </Link>
        )}
        {cursor && (
          <Link href={tracesHref(filters.url)} className="text-accent hover:underline">
            ← Newest
          </Link>
        )}
        <span className="ml-auto text-faint text-xs">Updates every 5 s</span>
      </div>
      {(traces.length > 0 || filtered || cursor) && (
        <FilterBar filters={filters.url} facets={facets} />
      )}

      {traces.length === 0 ? (
        filtered ? (
          <div className="flex-1 grid place-items-center p-8 text-center">
            <div className="flex flex-col gap-2 items-center">
              <h2 className="text-[15px] font-semibold">No traces match these filters</h2>
              <Link href="/traces" className="text-accent hover:underline">
                Clear filters
              </Link>
              <EnvHiddenNote env={env} />
            </div>
          </div>
        ) : (
          <EmptyState projectId={project.projectId} env={env} />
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

async function EmptyState({ projectId, env }: { projectId: string; env: EnvChoice }) {
  // The switch may be hiding runs: say so instead of showing first-trace onboarding.
  if (env !== "all" && (await store.listTraces(projectId, { limit: 1 })).traces.length > 0)
    return (
      <div className="flex-1 grid place-items-center p-8 text-center">
        <div className="flex flex-col gap-3 items-center">
          <h2 className="text-[15px] font-semibold">
            No {env === "prod" ? "production" : "eval"} runs yet
          </h2>
          <EnvHiddenNote env={env} />
        </div>
      </div>
    );
  const keys = await listApiKeys(db, projectId);
  return (
    <FirstTrace
      endpoint={process.env.AGENTSCOPE_PUBLIC_INGEST_URL ?? "http://localhost:4000"}
      hasKeys={keys.some((k) => !k.revokedAt)}
    />
  );
}

/** "Dec 4, 10:00 – 10:01" for a chart-click window. */
function fmtWindow(from: number, to: number) {
  const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
  const time = (t: number) =>
    new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return day(from) === day(to - 1)
    ? `${day(from)}, ${time(from)} – ${time(to)}`
    : `${day(from)} ${time(from)} – ${day(to)} ${time(to)}`;
}
