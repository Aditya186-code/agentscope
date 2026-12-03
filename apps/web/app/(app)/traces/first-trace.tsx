"use client";

import { useState, useTransition } from "react";
import { createKeyAction } from "../actions";
import { CopyField, Snippet } from "../snippet";

/** Empty project: create a key in place, show the snippet with it, wait for the first trace. */
export function FirstTrace({ endpoint, hasKeys }: { endpoint: string; hasKeys: boolean }) {
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[680px] mx-auto px-6 py-10 flex flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[17px] font-semibold">Send your first trace</h2>
          <p className="text-muted">
            About two minutes: create a key, paste two lines into your agent, run it. This page
            updates by itself.
          </p>
        </div>

        <ol className="flex flex-col gap-5">
          <li className="flex flex-col gap-2">
            <Step n={1} done={key !== null}>
              Create an API key
            </Step>
            {key ? (
              <div className="flex flex-col gap-1.5 pl-8">
                <CopyField value={key} label="API key" />
                <p className="text-faint text-[12px]">
                  Shown once. It's already filled into the code below.
                </p>
              </div>
            ) : (
              <div className="pl-8 flex items-center gap-3">
                <button
                  type="button"
                  disabled={pending}
                  className="h-9 px-4 rounded-md bg-accent text-on-accent font-medium hover:opacity-90 disabled:opacity-60"
                  onClick={() => {
                    setError(null);
                    start(async () => {
                      try {
                        const res = await createKeyAction("First key");
                        if (res.ok) setKey(res.key);
                        else setError(res.error);
                      } catch {
                        setError("Couldn't create the key. Try again.");
                      }
                    });
                  }}
                >
                  {pending ? "Creating…" : "Create key"}
                </button>
                {hasKeys && (
                  <span className="text-faint text-[12px]">
                    or use an existing key from Settings
                  </span>
                )}
                {error && <span className="text-error text-[12px]">{error}</span>}
              </div>
            )}
          </li>
          <li className="flex flex-col gap-2">
            <Step n={2}>Add it to your agent</Step>
            <div className="pl-8">
              <Snippet title="Setup" apiKey={key ?? "as_live_…"} endpoint={endpoint} />
            </div>
          </li>
          <li className="flex flex-col gap-2">
            <Step n={3}>Run your agent</Step>
            <p className="pl-8 flex items-center gap-2 text-muted" aria-live="polite">
              <span className="relative flex size-2">
                <span className="absolute inset-0 rounded-full bg-accent opacity-60 animate-ping" />
                <span className="relative size-2 rounded-full bg-accent" />
              </span>
              Waiting for the first trace…
            </p>
          </li>
        </ol>
      </div>
    </div>
  );
}

function Step({ n, done, children }: { n: number; done?: boolean; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-3 font-medium">
      <span
        className={`grid place-items-center size-5 rounded-full text-[11px] tabular ${done ? "bg-ok text-on-accent" : "bg-raised text-muted border border-line"}`}
        aria-hidden
      >
        {done ? "✓" : n}
      </span>
      {children}
    </span>
  );
}
