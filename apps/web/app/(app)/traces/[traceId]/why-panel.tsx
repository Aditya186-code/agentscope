"use client";

import type { Explanation } from "@agentscope/evals";
import Link from "next/link";
import { useEffect, useState } from "react";
import { type ExplanationView, explainTraceAction, getExplanationAction } from "../../actions";

export type ReplayFix = NonNullable<Explanation["fix"]> & { replaySpanId: string };

const CONFIDENCE = { low: "text-faint", medium: "text-warn", high: "text-ok" } as const;

/** "Why did this fail?": asks the worker (Claude, project key), polls, shows culprit + fix. */
export function WhyPanel({
  traceId,
  spanName,
  onSelect,
  onReplay,
  onClose,
}: {
  traceId: string;
  spanName: (id: string) => string | null;
  onSelect: (spanId: string) => void;
  onReplay: (fix: ReplayFix) => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<ExplanationView>({ status: "pending" });
  const [again, setAgain] = useState(0);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const v = await getExplanationAction(traceId).catch(
        () => ({ status: "error", error: "Couldn't reach the server." }) as const,
      );
      if (!alive) return;
      setView(v);
      if (v.status === "pending") timer = setTimeout(poll, 1500);
    };
    explainTraceAction(traceId, again > 0)
      .then((v) => {
        if (!alive) return;
        setView(v);
        if (v.status === "pending") timer = setTimeout(poll, 1500);
      })
      .catch(() => alive && setView({ status: "error", error: "Couldn't reach the server." }));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [traceId, again]);

  return (
    <section
      aria-label="Why did this fail?"
      aria-live="polite"
      className="border-b border-line bg-surface px-4 py-3 flex flex-col gap-2"
    >
      <div className="flex items-center gap-2">
        <span className="text-[11px] uppercase tracking-wider text-faint">Why did this fail?</span>
        {view.status === "done" && (
          <span className={`text-[11px] ${CONFIDENCE[view.result.confidence]}`}>
            {view.result.confidence} confidence
          </span>
        )}
        <span className="ml-auto flex gap-3 text-[12px]">
          {(view.status === "done" || view.status === "error") && (
            <button
              type="button"
              className="text-muted hover:text-fg"
              onClick={() => {
                setView({ status: "pending" });
                setAgain((n) => n + 1);
              }}
            >
              Ask again
            </button>
          )}
          <button type="button" className="text-muted hover:text-fg" onClick={onClose}>
            Close
          </button>
        </span>
      </div>

      {view.status === "pending" && (
        <p className="text-muted flex items-center gap-2">
          <span className="size-2 rounded-full bg-accent animate-pulse" />
          Claude is reading the run…
        </p>
      )}
      {view.status === "error" && (
        <p className="text-error text-[13px]">
          {view.error}{" "}
          {view.error.includes("Model provider") && (
            <Link href="/settings?tab=provider" className="text-accent hover:underline">
              Open Settings
            </Link>
          )}
        </p>
      )}
      {view.status === "done" && (
        <div className="flex flex-col gap-2 max-w-[900px]">
          <p className="font-medium">{view.result.summary}</p>
          <p className="text-muted leading-relaxed whitespace-pre-wrap">{view.result.cause}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="h-7 px-2.5 rounded-md border border-line bg-bg hover:bg-raised text-[12px]"
              onClick={() => onSelect(view.result.culpritSpanId)}
            >
              Go to the step: {spanName(view.result.culpritSpanId) ?? view.result.culpritSpanId}
            </button>
          </div>
          <div className="rounded-md bg-raised px-3 py-2 flex flex-col gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-faint">
              Suggested fix · {view.result.fix.kind.replace("_", " ")}
            </span>
            <p className="leading-relaxed">{view.result.fix.description}</p>
            {view.result.fix.replaySpanId && (
              <button
                type="button"
                className="self-start h-8 px-3 rounded-md bg-accent text-on-accent font-medium hover:opacity-90"
                onClick={() => onReplay(view.result.fix as ReplayFix)}
              >
                ↻ Replay with this fix
              </button>
            )}
          </div>
          <p className="text-[11px] text-faint">
            {view.model}
            {view.costUsd != null && ` · $${view.costUsd.toFixed(4)}`} · your Anthropic key
          </p>
        </div>
      )}
    </section>
  );
}
