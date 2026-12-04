import Link from "next/link";
import { IconTools } from "@/components/icons";
import { Badge, EmptyState, PageBody, PageHeader, Segmented } from "@/components/ui";
import {
  fillDays,
  fmtRate,
  KINDS,
  type Kind,
  parseKind,
  parseToolRange,
  splitComponent,
  TOOL_RANGES,
} from "@/lib/components";
import { getEnv, toStoreEnv } from "@/lib/env";
import { tracesHref } from "@/lib/filters";
import { fmtAgo, fmtCost, fmtDuration } from "@/lib/format";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { ListKeys } from "../traces/list-keys";
import { CallTrend, FailBar } from "./parts";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const TREND_DAYS = 14;

export default async function ToolsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; range?: string }>;
}) {
  const sp = await searchParams;
  const kind = parseKind(sp.kind);
  const range = parseToolRange(sp.range);
  const [{ project }, envChoice] = await Promise.all([requireContext(), getEnv()]);
  const env = toStoreEnv(envChoice);
  const now = Date.now();
  const since = new Date(now - TOOL_RANGES[range] * DAY);

  const all = await store.getComponents(project.projectId, { since, env });
  const rows = kind ? all.filter((r) => splitComponent(r.component).kind === kind) : all;
  const days = await store.getComponentDays(
    project.projectId,
    rows.slice(0, 50).map((r) => r.component),
    { since: new Date(now - (TREND_DAYS - 1) * DAY - (now % DAY)), env },
  );
  const trend = new Map<string, typeof days>();
  for (const d of days) trend.set(d.component, [...(trend.get(d.component) ?? []), d]);

  const count = (k: Kind) => all.filter((r) => splitComponent(r.component).kind === k).length;
  const href = (p: { kind?: Kind; range?: string }) => {
    const q = new URLSearchParams();
    if (p.kind) q.set("kind", p.kind);
    if (p.range && p.range !== "7d") q.set("range", p.range);
    const s = q.toString();
    return s ? `/tools?${s}` : "/tools";
  };
  const calls = rows.reduce((a, r) => a + r.calls, 0);
  const errors = rows.reduce((a, r) => a + r.errors, 0);
  const failing = rows.filter((r) => r.errors > 0).length;
  const showCost = rows.some((r) => r.costUsd > 0);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <PageHeader
        title="Tools & skills"
        description="Every skill, sub-agent, MCP server and tool your agents called: how often, how often it failed, and how long it took. Click one to see its runs."
      >
        <Segmented
          label="Kind"
          items={[
            { href: href({ range }), label: "All", active: !kind, count: all.length },
            ...(Object.keys(KINDS) as Kind[]).map((k) => ({
              href: href({ kind: k, range }),
              label: KINDS[k].plural,
              active: kind === k,
              count: count(k),
            })),
          ]}
        />
        <Segmented
          label="Time range"
          items={(Object.keys(TOOL_RANGES) as (keyof typeof TOOL_RANGES)[]).map((r) => ({
            href: href({ kind, range: r }),
            label: r,
            active: r === range,
          }))}
        />
        {rows.length > 0 && (
          <p className="text-xs text-muted ml-auto" data-testid="tools-summary">
            <span className="font-mono tabular text-fg">{calls.toLocaleString()}</span> calls ·{" "}
            <span className={errors ? "text-error" : ""}>
              <span className="font-mono tabular">{errors.toLocaleString()}</span> failed (
              {fmtRate(errors, calls)})
            </span>
            {failing > 0 && <> · {failing} failing</>}
          </p>
        )}
      </PageHeader>

      {rows.length === 0 ? (
        <PageBody>
          <Empty filtered={all.length > 0} />
        </PageBody>
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[920px] table-fixed border-collapse">
            <colgroup>
              <col />
              <col className="w-[132px]" />
              <col className="w-[84px]" />
              <col className="w-[112px]" />
              <col className="w-[132px]" />
              {showCost && <col className="w-[88px]" />}
              <col className="w-[96px]" />
            </colgroup>
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                <th className="font-medium pl-6 pr-4 py-2">Name</th>
                <th className="font-medium pr-4 py-2">Last 14 days</th>
                <th className="font-medium pr-4 py-2 text-right">Calls</th>
                <th className="font-medium pr-4 py-2 text-right">Failed</th>
                <th className="font-medium pr-4 py-2 text-right">p50 · p95</th>
                {showCost && (
                  <th
                    className="font-medium pr-4 py-2 text-right"
                    title="LLM calls made directly inside it (a sub-agent's own calls)"
                  >
                    Cost
                  </th>
                )}
                <th className="font-medium pr-6 py-2 text-right">Last used</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const { kind: k, name } = splitComponent(r.component);
                const runs = tracesHref({ component: r.component, range: range });
                const failed = tracesHref({
                  component: r.component,
                  status: "error",
                  range: range,
                });
                return (
                  <tr
                    key={r.component}
                    data-row
                    data-href={runs}
                    className="group relative border-t border-line hover:bg-raised data-[active=true]:bg-accent-soft"
                  >
                    <td className="pl-6 pr-4 py-2.5">
                      <span className="flex items-center gap-2 min-w-0">
                        <Badge>{k ? KINDS[k].label : "Other"}</Badge>
                        <Link
                          href={runs}
                          prefetch={false}
                          title={name}
                          className="font-medium font-mono text-sm truncate group-hover:text-accent after:absolute after:inset-0"
                        >
                          {name}
                        </Link>
                      </span>
                      {r.lastError && (
                        <span
                          className="mt-1 block text-2xs text-faint truncate"
                          title={r.lastError}
                        >
                          <span className="text-muted">Last error:</span>{" "}
                          {r.lastError.split("\n")[0]}
                        </span>
                      )}
                    </td>
                    <td className="pr-4 py-2.5">
                      <CallTrend days={fillDays(trend.get(r.component) ?? [], TREND_DAYS, now)} />
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular">
                      {r.calls.toLocaleString()}
                    </td>
                    <td className="pr-4 py-2.5 text-right">
                      {r.errors ? (
                        <Link
                          href={failed}
                          prefetch={false}
                          className="relative z-[1] block hover:underline"
                          title={`${r.errors} of ${r.calls} calls failed: show those runs`}
                        >
                          <FailBar
                            errors={r.errors}
                            calls={r.calls}
                            label={fmtRate(r.errors, r.calls)}
                          />
                        </Link>
                      ) : (
                        <FailBar errors={0} calls={r.calls} label="0%" />
                      )}
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular text-muted whitespace-nowrap">
                      {fmtDuration(r.p50Ms)} · {fmtDuration(r.p95Ms)}
                    </td>
                    {showCost && (
                      <td className="pr-4 py-2.5 text-right font-mono tabular text-muted">
                        {r.costUsd > 0 ? fmtCost(r.costUsd) : "—"}
                      </td>
                    )}
                    <td className="pr-6 py-2.5 text-right text-muted whitespace-nowrap">
                      {fmtAgo(r.lastSeen, now)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ListKeys autoRefresh={false} />
    </div>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  if (filtered)
    return (
      <EmptyState title="Nothing of this kind in this window">
        Try another kind or a longer time range.
      </EmptyState>
    );
  return (
    <EmptyState icon={<IconTools />} title="No tool calls yet">
      <p>
        Tool spans show up here automatically, grouped by tool, skill, sub-agent and MCP server.
      </p>
      <ul className="mt-3 text-left text-xs space-y-1.5">
        <li>
          <b className="text-fg">Claude Code / Agent SDK:</b> set{" "}
          <code className="font-mono">OTEL_LOG_TOOL_DETAILS=1</code> to get skill and sub-agent
          names. MCP servers come from the tool name.
        </li>
        <li>
          <b className="text-fg">TypeScript SDK:</b>{" "}
          <code className="font-mono">as.skill("refunds", fn)</code>, a nested{" "}
          <code className="font-mono">as.trace()</code> for a sub-agent,{" "}
          <code className="font-mono">wrapMcpClient(client)</code> for MCP.
        </li>
        <li>
          <b className="text-fg">Any SDK / OTel:</b> set the{" "}
          <code className="font-mono">skill.name</code>,{" "}
          <code className="font-mono">agent.name</code> or{" "}
          <code className="font-mono">mcp.server</code> attribute on a span.
        </li>
      </ul>
      <p className="mt-3 text-xs">
        <Link href="/docs/tools" className="text-accent hover:underline">
          Read the guide
        </Link>
      </p>
    </EmptyState>
  );
}
