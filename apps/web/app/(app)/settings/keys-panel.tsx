"use client";

import { useState, useTransition } from "react";
import { fmtAgo } from "@/lib/format";
import { createKeyAction, revokeKeyAction } from "../actions";

interface Key {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export function KeysPanel({ keys, endpoint }: { keys: Key[]; endpoint: string }) {
  const [created, setCreated] = useState<{ key: string; name: string } | null>(null);
  const [name, setName] = useState("");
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
              const res = await createKeyAction(name);
              if (res.ok) {
                setCreated({ key: res.key, name: res.name });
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
        <button
          type="submit"
          disabled={pending}
          className="h-9 px-4 rounded-md bg-accent text-white font-medium hover:opacity-90 disabled:opacity-60"
        >
          {pending ? "Creating…" : "Create key"}
        </button>
      </form>
      {error && <p className="text-error text-[12px]">{error}</p>}

      {created && <NewKey created={created} endpoint={endpoint} onDone={() => setCreated(null)} />}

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
                    <td className="py-2.5 pr-4">{fmtAgo(k.createdAt)}</td>
                    <td className="py-2.5 pr-4">{k.lastUsedAt ? fmtAgo(k.lastUsedAt) : "Never"}</td>
                    <td className="py-2.5 pr-4 text-right whitespace-nowrap">
                      {k.revokedAt ? (
                        <span className="text-[12px]">Revoked {fmtAgo(k.revokedAt)}</span>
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

function NewKey({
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

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2 items-stretch">
      <code
        title={label}
        className="flex-1 min-w-0 font-mono text-[12px] bg-surface border border-line rounded-md px-3 py-2 break-all select-all"
      >
        {value}
      </code>
      <button
        type="button"
        className="px-3 rounded-md border border-line bg-surface hover:bg-raised text-[12px] shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard blocked: the text is selectable */
          }
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function Snippet({ title, apiKey, endpoint }: { title: string; apiKey: string; endpoint: string }) {
  const env = `AGENTSCOPE_API_KEY=${apiKey}\nAGENTSCOPE_ENDPOINT=${endpoint}`;
  const code = `import Anthropic from "@anthropic-ai/sdk";
import { AgentScope, wrapAnthropic } from "@agentscope/sdk";

const scope = new AgentScope();                    // reads AGENTSCOPE_API_KEY
const claude = wrapAnthropic(new Anthropic(), scope);

await scope.trace("my-agent", { input: question }, async () => {
  const res = await claude.messages.create({ model: "claude-opus-5-5", max_tokens: 1024, messages });
  return res.content;
});
await scope.flush();`;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[12px] uppercase tracking-wider text-faint">{title}</h3>
      <p className="text-muted text-[12px]">1. Add to your agent's environment:</p>
      <pre className="font-mono text-[12px] bg-surface border border-line rounded-md p-3 overflow-x-auto">
        {env}
      </pre>
      <p className="text-muted text-[12px]">2. Wrap your Claude client and your agent run:</p>
      <pre className="font-mono text-[12px] bg-surface border border-line rounded-md p-3 overflow-x-auto">
        {code}
      </pre>
    </div>
  );
}
