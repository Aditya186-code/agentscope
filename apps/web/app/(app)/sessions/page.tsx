import Link from "next/link";
import { getEnv, toStoreEnv } from "@/lib/env";
import { fmtAgo, fmtCost, fmtTokens, previewInput } from "@/lib/format";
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
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Sessions</h1>
        <nav className="flex gap-1 ml-2" aria-label="Time range">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <Link
              key={r}
              href={r === "7d" ? "/sessions" : `/sessions?range=${r}`}
              aria-current={r === range ? "page" : undefined}
              className={`px-2 py-0.5 rounded-md text-[12px] ${r === range ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
            >
              {r}
            </Link>
          ))}
        </nav>
        <span className="text-faint tabular">{sessions.length}</span>
        <span className="ml-auto text-faint text-xs hidden md:inline">
          Runs that share a session id, read as one conversation
        </span>
      </div>

      {sessions.length === 0 ? (
        <div className="flex-1 grid place-items-center p-8">
          <div className="max-w-lg flex flex-col gap-3 text-muted">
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
          <table className="w-full min-w-[760px] border-collapse">
            <thead className="sticky top-0 bg-bg z-10">
              <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                <th className="font-medium px-4 py-2">First message</th>
                <th className="font-medium py-2 pr-4">User</th>
                <th className="font-medium py-2 pr-4 text-right">Turns</th>
                <th className="font-medium py-2 pr-4 text-right">Errors</th>
                <th className="font-medium py-2 pr-4 text-right">Tokens</th>
                <th className="font-medium py-2 pr-4 text-right">Cost</th>
                <th className="font-medium py-2 pr-4 text-right">Last active</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const href = `/sessions/${encodeURIComponent(s.sessionId)}`;
                return (
                  <tr
                    key={s.sessionId}
                    data-row
                    data-href={href}
                    className="group relative border-t border-line hover:bg-raised data-[active=true]:bg-accent-soft"
                  >
                    <td className="px-4 py-2.5 max-w-[520px]">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <Link
                          href={href}
                          prefetch={false}
                          className="truncate group-hover:text-accent after:absolute after:inset-0"
                        >
                          {previewInput(s.firstInput) || (
                            <span className="text-faint">(no input)</span>
                          )}
                        </Link>
                        <span className="text-[11px] text-faint font-mono truncate">
                          {s.sessionId}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 pr-4 text-muted truncate max-w-[180px]">
                      {s.userId ?? "—"}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular">{s.traces}</td>
                    <td
                      className={`py-2.5 pr-4 text-right font-mono tabular ${s.errors > 0 ? "text-error" : "text-faint"}`}
                    >
                      {s.errors}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular text-muted">
                      {fmtTokens(s.tokens)}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular">
                      {fmtCost(s.costUsd)}
                    </td>
                    <td className="py-2.5 pr-4 text-right text-muted whitespace-nowrap">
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
