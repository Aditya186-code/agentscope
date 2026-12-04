import { ISSUE_KINDS, listIssues } from "@agentscope/db";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { IconAlert } from "@/components/icons";
import {
  Badge,
  ButtonLink,
  EmptyState,
  NONE,
  PageBody,
  PageHeader,
  Panel,
  Segmented,
  Stat,
} from "@/components/ui";
import { fmtRate, KINDS, splitComponent } from "@/lib/components";
import { getEnv, toStoreEnv } from "@/lib/env";
import { tracesHref, type UrlFilters } from "@/lib/filters";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import {
  delta,
  deltaPts,
  errorRate,
  OVERVIEW_RANGES,
  type OverviewRange,
  previousWindow,
  resolveWindow,
} from "@/lib/overview";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { AutoRefresh } from "../auto-refresh";
import { EnvHiddenNote } from "../env-switch";
import { SpendLess } from "./spend-less";
import { TimeChart } from "./time-chart";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Home · AgentScope" };

const pct = (errors: number, traces: number) => (traces ? (errors / traces) * 100 : null);

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const [{ project }, env] = await Promise.all([requireContext(), getEnv()]);
  const w = resolveWindow(params);
  const prev = previousWindow(w);
  const pid = project.projectId;
  const e = toStoreEnv(env);
  const range = { since: w.since, until: w.until, env: e };

  const [cur, before, agents, models, costly, openIssues, components] = await Promise.all([
    store.getOverview(pid, { ...range, bucketSeconds: w.bucketSeconds }),
    store.getOverview(pid, { ...prev, env: e, bucketSeconds: w.bucketSeconds }),
    store.getBreakdown(pid, { ...range, by: "agent", limit: 6 }),
    store.getBreakdown(pid, { ...range, by: "model", limit: 6 }),
    store.topTracesByCost(pid, { ...range, limit: 5 }),
    listIssues(db, pid, { status: "open", limit: 5 }),
    store.getComponents(pid, { ...range, limit: 50 }),
  ]);
  const failingTools = components.filter((c) => c.errors > 0).slice(0, 5);
  const { totals, buckets } = cur;
  const p = before.totals;
  const times = buckets.map((b) => b.t.getTime());
  const ghost = <T,>(f: (b: (typeof before.buckets)[number]) => T) =>
    buckets.map((_, i) => (before.buckets[i] ? f(before.buckets[i]) : null));

  // Links keep the same window: a preset range, or the exact zoomed window.
  const win: UrlFilters = w.range
    ? { range: w.range }
    : { from: String(w.since.getTime()), to: String(w.until.getTime()) };
  const runs = (extra: UrlFilters = {}) => tracesHref({ ...win, ...extra });
  const vs = w.range ? `vs previous ${w.range}` : "vs previous period";
  const windowLabel = w.range
    ? OVERVIEW_RANGES[w.range].label
    : `${w.since.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} – ${w.until.toLocaleString([], { hour: "2-digit", minute: "2-digit" })}`;
  const curRate = pct(totals.errors, totals.traces);
  const maxModelCost = Math.max(...models.map((m) => m.costUsd), 0) || 1;

  return (
    <>
      {w.range && <AutoRefresh ms={15_000} />}
      <PageHeader
        title="Home"
        description={
          <>
            {windowLabel}
            {env !== "all" && (
              <span className="text-faint">
                {" "}
                · {env === "prod" ? "production runs" : "eval runs"}
              </span>
            )}
          </>
        }
        actions={
          <>
            {!w.range && (
              <>
                <Badge tone="accent">Zoomed</Badge>
                <ButtonLink href="/overview?range=24h" size="sm" variant="ghost">
                  Reset zoom
                </ButtonLink>
              </>
            )}
            <Segmented
              label="Time range"
              items={(Object.keys(OVERVIEW_RANGES) as OverviewRange[]).map((k) => ({
                href: `/overview?range=${k}`,
                label: k,
                active: k === w.range,
              }))}
            />
          </>
        }
      />
      <PageBody className="flex flex-col gap-5 max-w-[1440px]">
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          <Stat
            label="Runs"
            value={totals.traces.toLocaleString()}
            delta={delta(totals.traces, p.traces, "neutral")}
            hint={vs}
            href={runs()}
          />
          <Stat
            label="Error rate"
            value={errorRate(totals.errors, totals.traces)}
            delta={deltaPts(curRate, pct(p.errors, p.traces))}
            hint={totals.errors ? `${totals.errors.toLocaleString()} failed` : vs}
            href={runs({ status: "error" })}
            tone={totals.errors ? "error" : undefined}
          />
          <Stat
            label="p95 latency"
            value={totals.p95Ms == null ? NONE : fmtDuration(totals.p95Ms)}
            delta={delta(totals.p95Ms, p.p95Ms, "lower")}
            hint={totals.p50Ms == null ? vs : `p50 ${fmtDuration(totals.p50Ms)}`}
            href={runs(totals.p95Ms ? { dur: String(Math.floor(totals.p95Ms / 100) / 10) } : {})}
          />
          <Stat
            label="Cost"
            value={fmtCost(totals.costUsd)}
            delta={delta(totals.costUsd, p.costUsd, "lower")}
            hint={`${fmtTokens(totals.tokens)} tokens`}
            href={runs()}
          />
        </div>

        {totals.traces === 0 ? (
          <EmptyState
            title="No runs in this window"
            action={
              <ButtonLink href="/settings" variant="secondary">
                Get an API key
              </ButtonLink>
            }
          >
            Pick a longer range, or send runs from your agent.
            <div className="mt-3">
              <EnvHiddenNote env={env} />
            </div>
          </EmptyState>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <TimeChart
                title="Runs"
                headline={totals.traces.toLocaleString()}
                kind="bars"
                series={[
                  { label: "OK", color: "var(--accent)" },
                  { label: "Failed", color: "var(--error)" },
                ]}
                times={times}
                values={[buckets.map((b) => b.traces - b.errors), buckets.map((b) => b.errors)]}
                ghost={ghost((b) => b.traces)}
                format="count"
                bucketSeconds={w.bucketSeconds}
                drill=""
                zoom
              />
              <TimeChart
                title="Error rate"
                headline={errorRate(totals.errors, totals.traces)}
                kind="lines"
                series={[{ label: "Error rate", color: "var(--error)" }]}
                times={times}
                values={[buckets.map((b) => pct(b.errors, b.traces))]}
                ghost={ghost((b) => pct(b.errors, b.traces))}
                format="pct"
                bucketSeconds={w.bucketSeconds}
                drill="status=error"
                zoom
              />
              <TimeChart
                title="Latency"
                headline={totals.p95Ms == null ? undefined : `p95 ${fmtDuration(totals.p95Ms)}`}
                kind="lines"
                band
                series={[
                  { label: "p95", color: "var(--accent)" },
                  { label: "p50", color: "var(--muted)", dashed: true },
                ]}
                times={times}
                values={[buckets.map((b) => b.p95Ms), buckets.map((b) => b.p50Ms)]}
                ghost={ghost((b) => b.p95Ms)}
                format="ms"
                bucketSeconds={w.bucketSeconds}
                drill=""
                zoom
              />
              <TimeChart
                title="Cost"
                headline={fmtCost(totals.costUsd)}
                kind="bars"
                series={[{ label: "Cost", color: "var(--llm)" }]}
                times={times}
                values={[buckets.map((b) => b.costUsd)]}
                ghost={ghost((b) => b.costUsd)}
                format="usd"
                bucketSeconds={w.bucketSeconds}
                drill=""
                zoom
              />
            </div>
            <p className="-mt-2 text-xs text-faint">
              Click a bar to open those runs · drag across a chart to zoom · arrow keys read values
            </p>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
              <Panel
                title="Needs attention"
                actions={
                  <Link href="/issues" className="text-xs text-muted hover:text-fg">
                    All issues →
                  </Link>
                }
                bodyClassName=""
              >
                {openIssues.length === 0 ? (
                  <p className="p-4 text-muted">No open issues. 🎉</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {openIssues.map((i) => (
                      <li key={i.id}>
                        <Link
                          href={`/issues/${i.id}`}
                          className="flex items-start gap-2.5 px-4 py-2.5 hover:bg-raised/60"
                        >
                          <IconAlert className="size-4 mt-0.5 shrink-0 text-error" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{i.title}</span>
                            <span className="block text-xs text-muted truncate">
                              {ISSUE_KINDS[i.kind]?.label ?? i.kind} · {i.agent} · last{" "}
                              {fmtAgo(i.lastSeen)}
                            </span>
                          </span>
                          {i.firstSeen >= w.since && <Badge tone="warn">New</Badge>}
                          <span className="text-xs text-muted tabular shrink-0">{i.count}×</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Agents" bodyClassName="">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr>
                      <th className="text-left font-medium px-4 py-2">Agent</th>
                      <th className="text-right font-medium py-2">Runs</th>
                      <th className="text-right font-medium py-2">Failed</th>
                      <th className="text-right font-medium py-2 pr-4">p95</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {agents.map((a) => (
                      <tr key={a.key} className="border-t border-line hover:bg-raised/60">
                        <td className="px-4 py-2 max-w-0 w-1/2">
                          <Link
                            href={runs({ name: a.key })}
                            className="block truncate hover:underline"
                          >
                            {a.key}
                          </Link>
                        </td>
                        <td className="text-right py-2">{a.count.toLocaleString()}</td>
                        <td className="text-right py-2">
                          {a.errors ? (
                            <Link
                              href={runs({ name: a.key, status: "error" })}
                              className="text-error hover:underline"
                            >
                              {errorRate(a.errors, a.count)}
                            </Link>
                          ) : (
                            <span className="text-faint">0%</span>
                          )}
                        </td>
                        <td className="text-right py-2 pr-4 text-muted">
                          {a.p95Ms == null ? "—" : fmtDuration(a.p95Ms)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>

              <Panel title="Cost by model">
                {models.length === 0 ? (
                  <p className="text-muted">No model calls in this window.</p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {models.map((m) => (
                      <li key={m.key}>
                        <Link href={runs({ model: m.key })} className="group block">
                          <span className="flex items-baseline gap-2 text-sm">
                            <span className="truncate group-hover:underline">{m.key}</span>
                            <span className="ml-auto tabular font-medium">
                              {fmtCost(m.costUsd)}
                            </span>
                          </span>
                          <span className="mt-1 block h-1.5 rounded-full bg-raised overflow-hidden">
                            <span
                              className="block h-full rounded-full bg-llm"
                              style={{ width: `${Math.max(2, (m.costUsd / maxModelCost) * 100)}%` }}
                            />
                          </span>
                          <span className="mt-1 block text-xs text-faint tabular">
                            {m.count.toLocaleString()} calls
                            {m.errors ? ` · ${m.errors} failed` : ""}
                            {m.p95Ms != null ? ` · p95 ${fmtDuration(m.p95Ms)}` : ""}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {components.length > 0 && (
                <Panel
                  title="Failing tools & skills"
                  actions={
                    <Link href="/tools" className="text-xs text-muted hover:text-fg">
                      All tools →
                    </Link>
                  }
                  bodyClassName=""
                >
                  {failingTools.length === 0 ? (
                    <p className="p-4 text-muted">
                      No tool, skill or MCP call failed in this window.
                    </p>
                  ) : (
                    <ul className="divide-y divide-line" data-testid="failing-tools">
                      {failingTools.map((c) => {
                        const { kind, name } = splitComponent(c.component);
                        return (
                          <li key={c.component}>
                            <Link
                              href={runs({ component: c.component, status: "error" })}
                              className="flex items-center gap-3 px-4 py-2 hover:bg-raised/60 text-sm"
                            >
                              <Badge>{kind ? KINDS[kind].label : "Other"}</Badge>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-mono">{name}</span>
                                {c.lastError && (
                                  <span className="block truncate text-xs text-faint">
                                    {c.lastError.split("\n")[0]}
                                  </span>
                                )}
                              </span>
                              <span className="text-xs text-muted tabular shrink-0">
                                {c.errors}/{c.calls}
                              </span>
                              <span className="tabular font-medium w-12 text-right text-error">
                                {fmtRate(c.errors, c.calls)}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Panel>
              )}
              {costly.length > 0 && (
                <Panel
                  title="Most expensive runs"
                  actions={
                    <Link
                      href={runs({ cost: "0.05" })}
                      className="text-xs text-muted hover:text-fg"
                    >
                      All runs over $0.05 →
                    </Link>
                  }
                  bodyClassName=""
                >
                  <ul className="divide-y divide-line">
                    {costly.map((t) => (
                      <li key={t.traceId}>
                        <Link
                          href={`/traces/${t.traceId}`}
                          className="flex items-center gap-3 px-4 py-2 hover:bg-raised/60 text-sm"
                        >
                          <span
                            className={`size-2 rounded-full shrink-0 ${t.hasError ? "bg-error" : "bg-ok"}`}
                            aria-hidden
                          />
                          <span className="sr-only">{t.hasError ? "Failed" : "OK"}</span>
                          <span className="truncate flex-1">{t.name ?? "(unnamed)"}</span>
                          <span className="text-xs text-faint tabular">{fmtAgo(t.startTime)}</span>
                          <span className="text-xs text-muted tabular w-16 text-right">
                            {t.durationMs == null ? "—" : fmtDuration(t.durationMs)}
                          </span>
                          <span className="tabular font-medium w-16 text-right">
                            {fmtCost(t.costUsd)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </div>
          </>
        )}

        <Suspense fallback={null}>
          <SpendLess projectId={pid} />
        </Suspense>
      </PageBody>
    </>
  );
}
