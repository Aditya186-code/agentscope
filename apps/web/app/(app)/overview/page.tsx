import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getEnv, toStoreEnv } from "@/lib/env";
import { tracesHref } from "@/lib/filters";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { errorRate, OVERVIEW_RANGES, parseOverviewRange } from "@/lib/overview";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { AutoRefresh } from "../auto-refresh";
import { EnvHiddenNote } from "../env-switch";
import { SpendLess } from "./spend-less";
import { TimeChart } from "./time-chart";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview · AgentScope" };

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const range = parseOverviewRange((await searchParams).range);
  const { ms, bucketSeconds } = OVERVIEW_RANGES[range];
  const [{ project }, env] = await Promise.all([requireContext(), getEnv()]);
  const now = new Date();
  const { buckets, totals } = await store.getOverview(project.projectId, {
    since: new Date(now.getTime() - ms),
    until: now,
    bucketSeconds,
    env: toStoreEnv(env),
  });
  const times = buckets.map((b) => b.t.getTime());
  const href = (extra: Parameters<typeof tracesHref>[0] = {}) => tracesHref({ range, ...extra });

  // Every number links to the traces behind it (docs/PLAN.md §10).
  const tiles = [
    { label: "Traces", value: totals.traces.toLocaleString(), href: href() },
    {
      label: "Error rate",
      value: errorRate(totals.errors, totals.traces),
      sub: totals.errors ? `${totals.errors} failed` : undefined,
      href: href({ status: "error" }),
      bad: totals.errors > 0,
    },
    { label: "p50 duration", value: fmtDuration(totals.p50Ms), href: href() },
    {
      label: "p95 duration",
      value: fmtDuration(totals.p95Ms),
      sub: totals.p95Ms ? "slowest 5% →" : undefined,
      href: href(totals.p95Ms ? { dur: String(Math.floor(totals.p95Ms / 100) / 10) } : {}),
    },
    { label: "Cost", value: fmtCost(totals.costUsd), href: href() },
    { label: "Tokens", value: fmtTokens(totals.tokens), href: href() },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-auto">
      <AutoRefresh ms={10_000} />
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line shrink-0">
        <h1 className="font-semibold text-[14px]">Overview</h1>
        <nav className="flex gap-1 ml-2" aria-label="Time range">
          {Object.entries(OVERVIEW_RANGES).map(([key, r]) => (
            <Link
              key={key}
              href={`/overview?range=${key}`}
              title={r.label}
              aria-current={key === range ? "page" : undefined}
              className={`px-2 py-0.5 rounded-md text-[12px] ${key === range ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
            >
              {key}
            </Link>
          ))}
        </nav>
        <span className="ml-auto text-faint text-xs">Updates every 10 s</span>
      </div>

      <div className="p-4 flex flex-col gap-4 max-w-[1400px] w-full">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {tiles.map((t) => (
            <Link
              key={t.label}
              href={t.href}
              className="bg-surface border border-line rounded-lg px-4 py-3 hover:border-faint flex flex-col gap-1"
            >
              <span className="text-[12px] text-muted">{t.label}</span>
              <span
                className={`text-[22px] font-semibold tabular tracking-tight ${t.bad ? "text-error" : ""}`}
              >
                {t.value}
              </span>
              {t.sub && <span className="text-[11px] text-faint">{t.sub}</span>}
            </Link>
          ))}
        </div>

        {totals.traces === 0 ? (
          <div className="bg-surface border border-line rounded-lg p-10 text-center flex flex-col gap-2">
            <p className="font-medium">No traces in this range</p>
            <p className="text-muted">
              Pick a longer range above, or send traces with an API key from{" "}
              <Link href="/settings" className="text-accent hover:underline">
                Settings
              </Link>
              .
            </p>
            <div className="mt-2">
              <EnvHiddenNote env={env} />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <TimeChart
              title="Traces"
              kind="bars"
              series={[
                { label: "OK", color: "var(--accent)" },
                { label: "Failed", color: "var(--error)" },
              ]}
              times={times}
              values={[buckets.map((b) => b.traces - b.errors), buckets.map((b) => b.errors)]}
              format="count"
              bucketSeconds={bucketSeconds}
            />
            <TimeChart
              title="Duration"
              kind="lines"
              series={[
                { label: "p95", color: "var(--accent)" },
                { label: "p50", color: "var(--muted)", dashed: true },
              ]}
              times={times}
              values={[buckets.map((b) => b.p95Ms), buckets.map((b) => b.p50Ms)]}
              format="ms"
              bucketSeconds={bucketSeconds}
            />
            <TimeChart
              title="Cost"
              kind="bars"
              series={[{ label: "Cost", color: "var(--llm)" }]}
              times={times}
              values={[buckets.map((b) => b.costUsd)]}
              format="usd"
              bucketSeconds={bucketSeconds}
            />
            <TimeChart
              title="Tokens"
              kind="bars"
              series={[{ label: "Tokens", color: "var(--retrieval)" }]}
              times={times}
              values={[buckets.map((b) => b.tokens)]}
              format="count"
              bucketSeconds={bucketSeconds}
            />
          </div>
        )}
        <Suspense fallback={null}>
          <SpendLess projectId={project.projectId} />
        </Suspense>
      </div>
    </div>
  );
}
