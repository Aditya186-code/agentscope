"use client";

import { useState, useTransition } from "react";
import { fmtAgo } from "@/lib/format";
import { createKeyAction, revokeKeyAction } from "../actions";
import { CopyField, Snippet } from "../snippet";

type Scope = "ingest" | "read" | "feedback";

interface Key {
  id: string;
  name: string;
  prefix: string;
  scope: Scope;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export function KeysPanel({
  keys,
  endpoint,
  appUrl,
  now,
}: {
  keys: Key[];
  endpoint: string;
  appUrl: string;
  /** Server time, so "Xs ago" renders the same on server and client (no hydration mismatch). */
  now: number;
}) {
  const [created, setCreated] = useState<{
    key: string;
    name: string;
    scope: Scope;
  } | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<Scope>("ingest");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState<string | null>(null);
  const active = keys.filter((k) => !k.revokedAt);
  const revoked = keys.filter((k) => k.revokedAt);

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            try {
              const res = await createKeyAction(name, scope);
              if (res.ok) {
                setCreated({ key: res.key, name: res.name, scope: res.scope });
                setName("");
              } else setError(res.error);
            } catch (err) {
              setError(err instanceof Error ? err.message : "Couldn't create the key. Try again.");
            }
          });
        }}
      >
        <label htmlFor="key-name" className="sr-only">
          Key name
        </label>
        <input
          id="key-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={64}
          placeholder="Key name, e.g. production or laptop"
          className="h-9 px-3 rounded-md bg-surface border border-line focus:border-accent outline-none flex-1 min-w-[220px] placeholder:text-faint"
        />
        <label htmlFor="key-scope" className="sr-only">
          Key type
        </label>
        <select
          id="key-scope"
          value={scope}
          onChange={(e) => setScope(e.target.value as Scope)}
          className="h-9 px-2 rounded-md bg-surface border border-line focus:border-accent outline-none"
        >
          <option value="ingest">Ingest (send traces, CI evals)</option>
          <option value="read">Read-only (API, MCP)</option>
          <option value="feedback">Feedback (public, for your frontend)</option>
        </select>
        <button
          type="submit"
          disabled={pending}
          className="h-9 px-4 rounded-md bg-accent text-on-accent font-medium hover:opacity-90 disabled:opacity-60"
        >
          {pending ? "Creating…" : "Create key"}
        </button>
      </form>
      {error && <p className="text-error text-[12px]">{error}</p>}

      {created &&
        (created.scope === "read" ? (
          <NewReadKey created={created} appUrl={appUrl} onDone={() => setCreated(null)} />
        ) : created.scope === "feedback" ? (
          <NewFeedbackKey created={created} endpoint={endpoint} onDone={() => setCreated(null)} />
        ) : (
          <NewKey created={created} endpoint={endpoint} onDone={() => setCreated(null)} />
        ))}

      <div className="border border-line rounded-lg overflow-hidden bg-surface">
        {keys.length === 0 ? (
          <p className="px-4 py-6 text-muted text-center">
            No keys yet. Create one to start sending traces.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-faint border-b border-line">
                  <th className="font-medium px-4 py-2">Name</th>
                  <th className="font-medium py-2 pr-4">Key</th>
                  <th className="font-medium py-2 pr-4">Type</th>
                  <th className="font-medium py-2 pr-4">Created</th>
                  <th className="font-medium py-2 pr-4">Last used</th>
                  <th className="font-medium py-2 pr-4 text-right" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {[...active, ...revoked].map((k) => (
                  <tr
                    key={k.id}
                    className={`border-t border-line first:border-t-0 ${k.revokedAt ? "text-faint" : ""}`}
                  >
                    <td className="px-4 py-2.5 font-medium">{k.name}</td>
                    <td className="py-2.5 pr-4 font-mono text-[12px]">{k.prefix}…</td>
                    <td className="py-2.5 pr-4 text-[12px] text-muted">
                      {k.scope === "read" ? "read-only" : k.scope}
                    </td>
                    <td className="py-2.5 pr-4">{fmtAgo(k.createdAt, now)}</td>
                    <td className="py-2.5 pr-4">
                      {k.lastUsedAt ? fmtAgo(k.lastUsedAt, now) : "Never"}
                    </td>
                    <td className="py-2.5 pr-4 text-right whitespace-nowrap">
                      {k.revokedAt ? (
                        <span className="text-[12px]">Revoked {fmtAgo(k.revokedAt, now)}</span>
                      ) : confirming === k.id ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="text-[12px] text-muted">
                            Agents using it will stop sending.
                          </span>
                          <button
                            type="button"
                            disabled={pending}
                            className="text-error font-medium hover:underline"
                            onClick={() =>
                              start(async () => {
                                await revokeKeyAction(k.id);
                                setConfirming(null);
                              })
                            }
                          >
                            Revoke
                          </button>
                          <button
                            type="button"
                            className="text-muted hover:underline"
                            onClick={() => setConfirming(null)}
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="text-muted hover:text-error"
                          onClick={() => setConfirming(k.id)}
                        >
                          Revoke…
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!created && (
        <Snippet
          title="Send your first trace"
          apiKey={active.length ? "<your key>" : "as_live_…"}
          endpoint={endpoint}
        />
      )}
    </div>
  );
}

export function NewKey({
  created,
  endpoint,
  onDone,
}: {
  created: { key: string; name: string };
  endpoint: string;
  onDone: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 border border-accent rounded-lg p-4 bg-accent-soft">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">Key "{created.name}" created</h3>
        <p className="text-muted">Copy it now. You won't be able to see it again.</p>
      </div>
      <CopyField value={created.key} label="API key" />
      <Snippet title="Use it" apiKey={created.key} endpoint={endpoint} />
      <button type="button" onClick={onDone} className="self-start text-muted hover:text-fg">
        I've saved it
      </button>
    </div>
  );
}

/** A read key: show it once plus the MCP config for Claude Code / Cursor. */
function NewReadKey({
  created,
  appUrl,
  onDone,
}: {
  created: { key: string; name: string };
  appUrl: string;
  onDone: () => void;
}) {
  const cmd = `claude mcp add agentscope -e AGENTSCOPE_API_KEY=${created.key} -e AGENTSCOPE_URL=${appUrl} -- pnpm --silent --dir /path/to/agentscope agentscope mcp`;
  return (
    <div className="flex flex-col gap-3 border border-accent rounded-lg p-4 bg-accent-soft">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">Read-only key "{created.name}" created</h3>
        <p className="text-muted">
          Copy it now. You won't be able to see it again. It can read traces, issues and sessions
          (the read API and MCP server) but can't send data.
        </p>
      </div>
      <CopyField value={created.key} label="API key" />
      <CopyField value={cmd} label="Add to Claude Code" />
      <p className="text-[12px] text-muted">
        Replace <code className="font-mono">/path/to/agentscope</code> with your checkout. API:{" "}
        <code className="font-mono">curl -H "Authorization: Bearer …" {appUrl}/api/v1/issues</code>
      </p>
      <button type="button" onClick={onDone} className="self-start text-muted hover:text-fg">
        I've saved it
      </button>
    </div>
  );
}

/** A feedback key is safe to ship in browser code: it can only send end-user feedback. */
function NewFeedbackKey({
  created,
  endpoint,
  onDone,
}: {
  created: { key: string; name: string };
  endpoint: string;
  onDone: () => void;
}) {
  const call = `sendFeedback({ endpoint: "${endpoint}", key: "${created.key}", traceId, score: "up" })`;
  return (
    <div className="flex flex-col gap-3 border border-accent rounded-lg p-4 bg-accent-soft">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold">Feedback key "{created.name}" created</h3>
        <p className="text-muted">
          Safe to put in your frontend: it can only send thumbs up/down and comments to{" "}
          <code className="font-mono">POST /v1/feedback</code>. Copy it now; it isn't shown again.
        </p>
      </div>
      <CopyField value={created.key} label="API key" />
      <CopyField value={call} label="From @agentscope/sdk/feedback" />
      <button type="button" onClick={onDone} className="self-start text-muted hover:text-fg">
        I've saved it
      </button>
    </div>
  );
}
