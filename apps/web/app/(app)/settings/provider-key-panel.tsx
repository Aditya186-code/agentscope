"use client";

import { useState, useTransition } from "react";
import { removeProviderKeyAction, saveProviderKeyAction } from "../actions";

export interface ProviderKeyView {
  last4: string;
  baseUrl: string | null;
  updatedAt: string;
}

/** Anthropic key used for replays. Write-only: after saving, only the last 4 characters show. */
export function ProviderKeyPanel({ current }: { current: ProviderKeyView | null }) {
  const [editing, setEditing] = useState(!current);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const field =
    "h-8 px-2.5 rounded-md bg-surface border border-line focus:border-accent outline-none text-[13px] placeholder:text-faint";

  if (current && !editing)
    return (
      <div className="flex items-center gap-3 bg-surface border border-line rounded-lg px-4 py-3">
        <span className="font-medium">Anthropic</span>
        <code className="font-mono text-[12px] text-muted">•••• {current.last4}</code>
        {current.baseUrl && (
          <span className="text-[12px] text-faint truncate">via {current.baseUrl}</span>
        )}
        <span className="text-[12px] text-faint ml-auto">
          updated {new Date(current.updatedAt).toLocaleDateString()}
        </span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="text-accent hover:underline"
        >
          Replace
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => void (await removeProviderKeyAction()))}
          className="text-muted hover:text-error"
        >
          Remove
        </button>
      </div>
    );

  return (
    <form
      className="flex flex-col gap-3 bg-surface border border-line rounded-lg p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setError(null);
        start(async () => {
          const res = await saveProviderKeyAction({
            apiKey: String(f.get("apiKey") ?? ""),
            baseUrl: String(f.get("baseUrl") ?? ""),
          });
          if (res.ok) setEditing(false);
          else setError(res.error);
        });
      }}
    >
      <div className="grid sm:grid-cols-[1fr_1fr] gap-3">
        <label className="flex flex-col gap-1" htmlFor="provider-key">
          <span className="text-[12px] text-muted">Anthropic API key</span>
          <input
            id="provider-key"
            name="apiKey"
            type="password"
            autoComplete="off"
            required
            placeholder="sk-ant-…"
            className={`${field} font-mono`}
          />
        </label>
        <label className="flex flex-col gap-1" htmlFor="provider-base-url">
          <span className="text-[12px] text-muted">Base URL (optional, for a gateway)</span>
          <input
            id="provider-base-url"
            name="baseUrl"
            defaultValue={current?.baseUrl ?? ""}
            placeholder="https://api.anthropic.com"
            className={field}
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="text-error text-[12px]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="h-8 px-3 rounded-md bg-accent text-on-accent font-medium disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save key"}
        </button>
        {current && (
          <button type="button" onClick={() => setEditing(false)} className="h-8 px-3 text-muted">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
