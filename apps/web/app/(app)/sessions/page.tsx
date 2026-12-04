import Link from "next/link";
import { Badge, NONE, PageHeader, Segmented } from "@/components/ui";
import { getEnv, toStoreEnv } from "@/lib/env";
import { fmtAgo, fmtCost, fmtDuration, fmtTokens, previewInput } from "@/lib/format";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { EnvHiddenNote } from "../env-switch";
import { ListKeys } from "../traces/list-keys";

export const dynamic = "force-dynamic";

const RANGES = { "24h": 1, "7d": 7, "30d": 30 } as const;
type Range = keyof typeof RANGES;

export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const { range: raw } = await searchParams;
  const range: Range = raw && raw in RANGES ? (raw as Range) : "7d";
  const [{ project }, env] = await Promise.all([requireContext(), getEnv()]);
  const since = new Date(Date.now() - RANGES[range] * 86_400_000);
  const sessions = await store.listSessions(project.projectId, {
    since,
    limit: 200,
    env: toStoreEnv(env),
  });
  const now = Date.now();

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <PageHeader
        title="Sessions"
        description="Runs that share a session id, read as one conversation. Turns where the user pushes back are flagged."
      >
        <Segmented
          label="Time range"
          items={(Object.keys(RANGES) as Range[]).map((r) => ({
            href: r === "7d" ? "/sessions" : `/sessions?range=${r}`,
            label: `Last ${r}`,
            active: r === range,
            count: r === range ? sessions.length : undefined,
          }))}
        />
      </PageHeader>

      {sessions.length === 0 ? (
        <div className="px-6 py-8">
          <div className="max-w-xl flex flex-col gap-3 text-muted border border-dashed border-line-strong rounded-panel px-6 py-8">
            <h2 className="text-[15px] font-semibold text-fg">No sessions yet</h2>
            <p>
              Give each run of a chat the same session id and it shows up here as one conversation,
              with turns where the user pushes back flagged.
            </p>
            <pre className="rounded-md bg-raised px-3 py-2 text-[12px] font-mono text-fg overflow-x-auto">
              {`scope.trace("chat-turn", fn, { sessionId: chat.id, userId: user.id })`}
            </pre>
            <p className="text-[12px]">
              Python: <code className="font-mono">session_id=</code> · OTel:{" "}
              <code className="font-mono">session.id</code>
            </p>
            <EnvHiddenNote env={env} />
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[880px] table-fixed border-collapse">
            <colgroup>
              <col />
              <col className="w-[140px]" />
              <col className="w-[72px]" />
              <col className="w-[96px]" />
              <col className="w-[84px]" />
              <col className="w-[80px]" />
              <col className="w-[84px]" />
              <col className="w-[104px]" />
            </colgroup>
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                <th className="font-medium pl-6 pr-4 py-2">First message</th>
                <th className="font-medium pr-4 py-2">User</th>
                <th className="font-medium pr-4 py-2 text-right">Turns</th>
                <th className="font-medium pr-4 py-2">Failed</th>
                <th className="font-medium pr-4 py-2 text-right">Length</th>
                <th className="font-medium pr-4 py-2 text-right">Tokens</th>
                <th className="font-medium pr-4 py-2 text-right">Cost</th>
                <th className="font-medium pr-6 py-2 text-right">Last active</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const href = `/sessions/${encodeURIComponent(s.sessionId)}`;
                const span =
                  s.firstAt && s.lastAt ? s.lastAt.getTime() - s.firstAt.getTime() : null;
                return (
                  <tr
                    key={s.sessionId}
                    data-row
                    data-href={href}
                    className="group relative border-t border-line hover:bg-raised data-[active=true]:bg-accent-soft"
                  >
                    <td className="pl-6 pr-4 py-2.5">
                      <Link
                        href={href}
                        prefetch={false}
                        className="block truncate group-hover:text-accent after:absolute after:inset-0"
                      >
                        {previewInput(s.firstInput) || (
                          <span className="text-faint">(no input)</span>
                        )}
                      </Link>
                      <span className="block text-2xs text-faint font-mono truncate">
                        {s.sessionId}
                      </span>
                    </td>
                    <td className="pr-4 py-2.5 text-muted font-mono text-xs truncate">
                      {s.userId ?? NONE}
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular">{s.traces}</td>
                    <td className="pr-4 py-2.5">
                      {s.errors > 0 ? (
                        <Badge tone="error">
                          {s.errors} of {s.traces}
                        </Badge>
                      ) : (
                        NONE
                      )}
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular text-muted">
                      {span != null && span > 0 ? fmtDuration(span) : NONE}
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular text-muted">
                      {fmtTokens(s.tokens)}
                    </td>
                    <td className="pr-4 py-2.5 text-right font-mono tabular">
                      {fmtCost(s.costUsd)}
                    </td>
                    <td className="pr-6 py-2.5 text-right text-muted whitespace-nowrap">
                      {fmtAgo(s.lastAt, now)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ListKeys autoRefresh />
    </div>
  );
}
