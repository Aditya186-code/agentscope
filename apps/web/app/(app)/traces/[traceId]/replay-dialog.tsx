"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { startReplayAction } from "../../actions";

const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

function systemText(system: unknown): string {
  if (typeof system === "string") return system;
  if (Array.isArray(system))
    return system
      .map((b) => (b && typeof b === "object" && "text" in b ? String(b.text) : ""))
      .filter(Boolean)
      .join("\n\n");
  return "";
}

/**
 * "Replay from this step": edit the system prompt / model / max tokens and
 * re-run from this LLM call. Loaded only when opened.
 */
export function ReplayDialog({
  traceId,
  spanId,
  input,
  initial,
  onClose,
}: {
  traceId: string;
  spanId: string;
  input: unknown;
  /** Pre-filled edits (a suggested fix); the original stays the baseline for "changed". */
  initial?: { system?: string; model?: string; maxTokens?: number };
  onClose: () => void;
}) {
  const router = useRouter();
  const req = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const original = {
    system: systemText(req.system),
    model: String(req.model ?? ""),
    maxTokens: Number(req.max_tokens) || undefined,
  };
  const [system, setSystem] = useState(initial?.system ?? original.system);
  const [model, setModel] = useState(initial?.model ?? original.model);
  const [maxTokens, setMaxTokens] = useState(
    String(initial?.maxTokens ?? original.maxTokens ?? ""),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus(), []);

  const changed =
    system !== original.system ||
    model !== original.model ||
    maxTokens !== String(original.maxTokens ?? "");

  const submit = () =>
    start(async () => {
      setError(null);
      const res = await startReplayAction(traceId, spanId, {
        // Only send what changed, so untouched prompts keep their original blocks (and cache_control).
        ...(system !== original.system ? { system } : {}),
        ...(model !== original.model ? { model } : {}),
        ...(maxTokens && maxTokens !== String(original.maxTokens ?? "")
          ? { maxTokens: Number(maxTokens) }
          : {}),
      });
      if (!res.ok) return setError(res.error);
      onClose();
      router.push(
        `/compare?a=${encodeURIComponent(traceId)}&b=${encodeURIComponent(res.replayTraceId)}`,
      );
    });

  const field =
    "px-2.5 rounded-md bg-bg border border-line focus:border-accent outline-none text-[13px]";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh] px-4">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-black/30 cursor-default"
        onClick={onClose}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Replay from this step"
        className="relative w-full max-w-[720px] bg-surface border border-line rounded-xl shadow-2xl flex flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
      >
        <div className="px-4 py-3 border-b border-line">
          <h2 className="font-semibold text-[14px]">Replay from this step</h2>
          <p className="text-muted text-[12px] mt-0.5">
            Re-runs this LLM call with your changes, then continues the agent. Tool calls that match
            the original run reuse their recorded results; a call the original never made stops the
            replay there.
          </p>
        </div>
        <div className="p-4 flex flex-col gap-3">
          <label className="flex flex-col gap-1" htmlFor="replay-system">
            <span className="text-[12px] text-muted">System prompt</span>
            <textarea
              id="replay-system"
              ref={area}
              value={system}
              onChange={(e) => setSystem(e.target.value)}
              rows={12}
              className={`${field} py-2 font-mono text-[12px] leading-relaxed resize-y`}
            />
          </label>
          <div className="grid grid-cols-[1fr_140px] gap-3">
            <label className="flex flex-col gap-1" htmlFor="replay-model">
              <span className="text-[12px] text-muted">Model</span>
              <input
                id="replay-model"
                list="replay-models"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className={`${field} h-8 font-mono`}
              />
              <datalist id="replay-models">
                {MODELS.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </label>
            <label className="flex flex-col gap-1" htmlFor="replay-max-tokens">
              <span className="text-[12px] text-muted">Max tokens</span>
              <input
                id="replay-max-tokens"
                inputMode="numeric"
                value={maxTokens}
                onChange={(e) => setMaxTokens(e.target.value.replace(/\D/g, ""))}
                className={`${field} h-8 font-mono tabular`}
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="text-error text-[12px]">
              {error}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 px-4 py-3 border-t border-line">
          <span className="text-[11px] text-faint">
            Uses this project&apos;s Anthropic key · <kbd>⌘</kbd>
            <kbd>↵</kbd> to run
          </span>
          <button type="button" onClick={onClose} className="ml-auto h-8 px-3 text-muted">
            Cancel
          </button>
          <button
            type="submit"
            disabled={pending}
            className="h-8 px-3 rounded-md bg-accent text-on-accent font-medium disabled:opacity-60"
          >
            {pending ? "Starting…" : changed ? "Replay with changes" : "Replay as is"}
          </button>
        </div>
      </form>
    </div>
  );
}
