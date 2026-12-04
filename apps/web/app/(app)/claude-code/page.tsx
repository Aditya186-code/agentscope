import { CLAUDE_CODE_ROOT } from "@agentscope/db";
import Link from "next/link";
import { CopyBlock } from "@/components/copy-block";
import { IconTerminal } from "@/components/icons";
import { Badge, EmptyState, PageBody, PageHeader, Panel, Segmented, Stat } from "@/components/ui";
import {
  CODING_RANGES,
  type CodingRange,
  fillDaily,
  fmtSpan,
  parseCodingRange,
  pctChange,
  setupTips,
} from "@/lib/coding";
import { fmtRate, KINDS, splitComponent } from "@/lib/components";
import { getEnv, toStoreEnv } from "@/lib/env";
import { tracesHref, type UrlFilters } from "@/lib/filters";
import { fmtAgo, fmtCost, fmtTokens } from "@/lib/format";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { DailyBars } from "./daily-bars";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

export default async function ClaudeCodePage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const range = parseCodingRange((await searchParams).range);
  const [{ project }, envChoice] = await Promise.all([requireContext(), getEnv()]);
  const env = toStoreEnv(envChoice);
  const pid = project.projectId;
  const now = Date.now();
  const days = CODING_RANGES[range];
  const since = new Date(now - days * DAY);
  const [cur, prev, components] = await Promise.all([
    store.getCodingUsage(pid, { since, env }),
    store.getCodingUsage(pid, { since: new Date(now - 2 * days * DAY), until: since, env }),
    store.getComponents(pid, { since, env, rootName: CLAUDE_CODE_ROOT, limit: 50 }),
  ]);
  const t = cur.totals;
  const p = prev.totals;

  const runs = (extra: UrlFilters) =>
    tracesHref({ name: CLAUDE_CODE_ROOT, range: range === "24h" ? "24h" : range, ...extra });
  const header = (
    <PageHeader
      title="Claude Code"
      description="How your team uses Claude Code and the Agent SDK: what it costs, who uses it, in which repos, and what slows it down."
    >
      <Segmented
        label="Time range"
        items={(Object.keys(CODING_RANGES) as CodingRange[]).map((r) => ({
          href: r === "7d" ? "/claude-code" : `/claude-code?range=${r}`,
          label: r,
          active: r === range,
        }))}
      />
    </PageHeader>
  );

  if (t.prompts === 0)
    return (
      <>
        {header}
        <PageBody>
          <EmptyState icon={<IconTerminal />} title="No Claude Code runs in this window">
            <p>
              Claude Code and the Agent SDK send their own traces. Set these before starting{" "}
              <code className="font-mono">claude</code> (or in the <code>env</code> block of{" "}
              <code className="font-mono">.claude/settings.json</code>):
            </p>
            <Setup />
            <p className="mt-3 text-xs">
              <Link href="/docs/claude" className="text-accent hover:underline">
                Setup guide
              </Link>
            </p>
          </EmptyState>
        </PageBody>
      </>
    );

  const toolCalls = components.reduce((a, c) => a + c.calls, 0);
  const toolErrors = components.reduce((a, c) => a + c.errors, 0);
  const tips = setupTips({
    users: cur.byUser.map((u) => u.key),
    repos: cur.byRepo.length,
    unnamed: components.some((c) => c.component.endsWith(":(unnamed)")),
  });
  const delta = (a: number, b: number, upIsGood?: boolean) => {
    const text = pctChange(a, b);
    return text ? { text, good: upIsGood === undefined ? undefined : a >= b === upIsGood } : null;
  };
  const maxModel = Math.max(...cur.models.map((m) => m.costUsd), 0.000001);
  const perPrompt = (cost: number, n: number) => (n ? fmtCost(cost / n) : "—");

  return (
    <>
      {header}
      <PageBody className="flex flex-col gap-5">
        <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
          <Stat
            label="Spend"
            value={fmtCost(t.costUsd)}
            delta={delta(t.costUsd, p.costUsd, false)}
            hint={`${perPrompt(t.costUsd, t.prompts)} per prompt`}
          />
          <Stat
            label="Prompts"
            value={t.prompts.toLocaleString()}
            delta={delta(t.prompts, p.prompts)}
            hint={`${t.sessions.toLocaleString()} sessions`}
            href={runs({})}
          />
          <Stat
            label="Developers"
            value={t.developers.toLocaleString()}
            delta={delta(t.developers, p.developers)}
            hint={`${fmtTokens(t.tokens)} tokens`}
          />
          <Stat
            label="Tool calls failed"
            value={fmtRate(toolErrors, toolCalls)}
            tone={toolCalls && toolErrors / toolCalls >= 0.1 ? "error" : undefined}
            hint={`${toolErrors.toLocaleString()} of ${toolCalls.toLocaleString()} calls`}
            href="/tools"
          />
          <Stat
            label="Waiting on permission"
            value={fmtSpan(cur.waits.totalMs)}
            hint={`${cur.waits.count.toLocaleString()} asks · ${cur.waits.rejected} rejected`}
          />
        </div>

        {tips.length > 0 && (
          <div className="rounded-panel border border-line bg-surface px-4 py-3 text-xs flex flex-col gap-2">
            {tips.map((tip) => (
              <div key={tip.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-muted">{tip.text}</span>
                <code className="font-mono text-fg bg-raised rounded px-1.5 py-0.5">{tip.env}</code>
              </div>
            ))}
          </div>
        )}

        <Panel title="Spend per day">
          <DailyBars days={fillDaily(cur.daily, days === 1 ? 7 : days, now)} />
        </Panel>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Panel title="Developers" bodyClassName="">
            <GroupTable
              testId="cc-developers"
              head="Developer"
              rows={cur.byUser}
              second={(g) => g.sessions.toLocaleString()}
              secondHead="Sessions"
              href={(k) => runs({ user: k })}
              failedHref={(k) => runs({ user: k, status: "error" })}
            />
          </Panel>
          <Panel title="Repos" bodyClassName="">
            {cur.byRepo.length === 0 ? (
              <p className="p-4 text-muted">No repo names yet (see the tip above).</p>
            ) : (
              <GroupTable
                testId="cc-repos"
                head="Repo"
                rows={cur.byRepo}
                second={(g) => g.developers.toLocaleString()}
                secondHead="Devs"
                href={(k) => runs({ tag: `repo:${k}` })}
                failedHref={(k) => runs({ tag: `repo:${k}`, status: "error" })}
              />
            )}
          </Panel>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Panel
            title="Skills, sub-agents & MCP"
            actions={
              <Link href="/tools" className="text-xs text-muted hover:text-fg">
                All tools →
              </Link>
            }
            bodyClassName=""
          >
            {components.filter((c) => !c.component.startsWith("tool:")).length === 0 ? (
              <p className="p-4 text-muted">No skills, sub-agents or MCP servers used.</p>
            ) : (
              <ul className="divide-y divide-line">
                {components
                  .filter((c) => !c.component.startsWith("tool:"))
                  .slice(0, 8)
                  .map((c) => {
                    const { kind, name } = splitComponent(c.component);
                    return (
                      <li key={c.component}>
                        <Link
                          href={runs({ component: c.component })}
                          className="flex items-center gap-3 px-4 py-2 hover:bg-raised/60 text-sm"
                        >
                          <Badge>{kind ? KINDS[kind].label : "Other"}</Badge>
                          <span className="truncate flex-1 font-mono">{name}</span>
                          <span className="text-xs text-muted tabular">
                            {c.calls.toLocaleString()} calls
                          </span>
                          <span
                            className={`tabular w-10 text-right text-xs ${
                              c.errors ? "text-error" : "text-faint"
                            }`}
                          >
                            {fmtRate(c.errors, c.calls)}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            )}
          </Panel>
          <Panel title="Spend by model">
            <ul className="flex flex-col gap-3">
              {cur.models.map((m) => (
                <li key={m.model}>
                  <Link href={runs({ model: m.model })} className="group block">
                    <span className="flex items-baseline gap-2 text-sm">
                      <span className="truncate group-hover:underline">{m.model}</span>
                      <span className="ml-auto tabular font-medium">{fmtCost(m.costUsd)}</span>
                    </span>
                    <span className="mt-1 block h-1.5 rounded-full bg-raised overflow-hidden">
                      <span
                        className="block h-full rounded-full bg-llm"
                        style={{ width: `${Math.max(2, (m.costUsd / maxModel) * 100)}%` }}
                      />
                    </span>
                    <span className="mt-1 block text-xs text-faint tabular">
                      {m.calls.toLocaleString()} calls
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <details className="text-xs text-muted">
          <summary className="cursor-pointer select-none hover:text-fg">
            Setup for more developers
          </summary>
          <div className="mt-2 max-w-3xl">
            <Setup />
          </div>
        </details>
      </PageBody>
    </>
  );
}

type Group = Awaited<ReturnType<typeof store.getCodingUsage>>["byUser"][number];

function GroupTable(props: {
  testId: string;
  head: string;
  rows: Group[];
  second: (g: Group) => string;
  secondHead: string;
  href: (key: string) => string;
  failedHref: (key: string) => string;
}) {
  return (
    <table className="w-full text-sm table-fixed" data-testid={props.testId}>
      <colgroup>
        <col />
        <col className="w-[72px]" />
        <col className="w-[72px]" />
        <col className="w-[84px]" />
        <col className="w-[80px]" />
        <col className="w-[84px]" />
      </colgroup>
      <thead className="text-xs text-muted">
        <tr>
          <th className="text-left font-medium px-4 py-2">{props.head}</th>
          <th className="text-right font-medium py-2">Prompts</th>
          <th className="text-right font-medium py-2">{props.secondHead}</th>
          <th className="text-right font-medium py-2">Spend</th>
          <th
            className="text-right font-medium py-2"
            title="Share of prompts where a step (tool or model call) failed"
          >
            Prompts w/ errors
          </th>
          <th className="text-right font-medium py-2 pr-4">Last</th>
        </tr>
      </thead>
      <tbody className="tabular">
        {props.rows.slice(0, 20).map((g) => (
          <tr key={g.key} className="border-t border-line hover:bg-raised/60">
            <td className="px-4 py-2">
              <Link
                href={props.href(g.key)}
                className="block truncate hover:underline"
                title={g.key}
                prefetch={false}
              >
                {g.key}
              </Link>
              <span className="block text-2xs text-faint">
                {g.prompts ? fmtCost(g.costUsd / g.prompts) : "—"} per prompt
              </span>
            </td>
            <td className="text-right py-2">{g.prompts.toLocaleString()}</td>
            <td className="text-right py-2 text-muted">{props.second(g)}</td>
            <td className="text-right py-2 font-medium">{fmtCost(g.costUsd)}</td>
            <td className="text-right py-2">
              {g.failed ? (
                <Link
                  href={props.failedHref(g.key)}
                  className="text-warn hover:underline"
                  prefetch={false}
                >
                  {fmtRate(g.failed, g.prompts)}
                </Link>
              ) : (
                <span className="text-faint">0%</span>
              )}
            </td>
            <td className="text-right py-2 pr-4 text-muted whitespace-nowrap">
              {fmtAgo(g.lastAt)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const SETUP = [
  "CLAUDE_CODE_ENABLE_TELEMETRY=1",
  "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1",
  "OTEL_TRACES_EXPORTER=otlp",
  "OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf",
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=<ingest>/v1/traces",
  'OTEL_EXPORTER_OTLP_TRACES_HEADERS="Authorization=Bearer <your ingest key>"',
  "OTEL_LOG_TOOL_DETAILS=1",
  "OTEL_METRICS_INCLUDE_REPOSITORY=1",
];

function Setup() {
  const ingest = process.env.AGENTSCOPE_PUBLIC_INGEST_URL ?? "http://localhost:4000";
  const text = SETUP.map((l) => `export ${l.replace("<ingest>", ingest)}`).join("\n");
  return (
    <div className="mt-3 text-left">
      <CopyBlock value={text} label="Claude Code environment" />
      <p className="mt-2 text-xs text-faint">
        Create the ingest key under Settings → API keys. <code>OTEL_LOG_TOOL_DETAILS</code> adds
        skill, sub-agent and MCP names; <code>OTEL_METRICS_INCLUDE_REPOSITORY</code> adds the repo.
      </p>
    </div>
  );
}
