"use client";

/**
 * Transcript view: the run read as a story. What the model said, then each tool call it
 * caused on one line with its result; sub-agents as collapsible cards. Loaded only when
 * someone picks this view (next/dynamic).
 */
import { useMemo } from "react";
import { fmtCost, fmtDuration } from "@/lib/format";
import { preview, usePayload } from "./payload";
import type { ViewSpan } from "./trace-view";

/** Past this many steps the transcript stops; the Tree view handles any size. */
const MAX_STEPS = 300;

type Props = {
  traceId: string;
  roots: ViewSpan[];
  childrenOf: Map<string, ViewSpan[]>;
  subtreeCost: Map<string, number>;
  selectedId: string;
  onSelect: (id: string) => void;
};

export function Transcript(props: Props) {
  // The first MAX_STEPS steps in reading order (depth-first).
  const shown = useMemo(() => {
    const ids = new Set<string>();
    const stack = [...props.roots].reverse();
    while (stack.length && ids.size < MAX_STEPS) {
      const s = stack.pop() as ViewSpan;
      ids.add(s.id);
      const kids = props.childrenOf.get(s.id) ?? [];
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i] as ViewSpan);
    }
    return ids;
  }, [props.roots, props.childrenOf]);
  const take = (id: string) => shown.has(id);
  const capped = shown.size >= MAX_STEPS;
  return (
    <div className="max-w-3xl mx-auto px-6 py-5 flex flex-col gap-3">
      {props.roots.map((r) => (
        <Node key={r.id} span={r} depth={0} take={take} {...props} />
      ))}
      {capped && (
        <p className="text-xs text-faint">
          Showing the first {MAX_STEPS} steps. Switch to Tree (t) for the whole run.
        </p>
      )}
    </div>
  );
}

function Node({
  span,
  depth,
  take,
  ...p
}: Props & { span: ViewSpan; depth: number; take: (id: string) => boolean }) {
  if (!take(span.id)) return null;
  const kids = p.childrenOf.get(span.id) ?? [];
  if (span.type === "agent" || depth === 0) {
    const body = (
      <>
        {depth === 0 && <IoCard span={span} which="input" {...p} />}
        {kids.map((k) => (
          <Node key={k.id} span={k} depth={depth + 1} take={take} {...p} />
        ))}
        <IoCard span={span} which="output" {...p} />
      </>
    );
    if (depth === 0) return body;
    return (
      <details open className="rounded-panel border border-line bg-surface">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: <summary> is natively interactive (Enter/Space toggle it) */}
        <summary
          className={`flex items-center gap-2 px-3 h-9 cursor-pointer select-none text-sm ${p.selectedId === span.id ? "bg-accent-soft rounded-t-panel" : ""}`}
          onClick={() => p.onSelect(span.id)}
        >
          <span className="size-2 rounded-[2px] bg-agent" aria-hidden />
          <span className="font-medium">{span.name ?? "agent"}</span>
          <span className="text-xs text-faint">sub-agent</span>
          {span.status === "error" && <span className="text-xs text-error">failed</span>}
          <Facts span={span} total={p.subtreeCost.get(span.id)} />
        </summary>
        <div className="px-3 pb-3 flex flex-col gap-3 border-t border-line pt-3">{body}</div>
      </details>
    );
  }
  if (span.type === "llm") return <LlmStep span={span} {...p} />;
  return (
    <>
      <ToolStep span={span} {...p} />
      {kids.map((k) => (
        <Node key={k.id} span={k} depth={depth + 1} take={take} {...p} />
      ))}
    </>
  );
}

function Facts({ span, total }: { span: ViewSpan; total?: number }) {
  const dur = span.start != null && span.end != null ? span.end - span.start : null;
  return (
    <span className="ml-auto flex items-center gap-3 text-xs text-faint tabular">
      {dur != null && <span>{fmtDuration(dur)}</span>}
      {span.costUsd != null && <span>{fmtCost(span.costUsd)}</span>}
      {total != null && total > 0 && total !== span.costUsd && (
        <span title="Total cost of this step and everything under it">∑ {fmtCost(total)}</span>
      )}
    </span>
  );
}

const stepCls = (sel: boolean, err: boolean) =>
  `w-full text-left rounded-panel border px-3 py-2.5 transition-colors ${
    sel
      ? "border-accent bg-accent-soft/60"
      : err
        ? "border-error/40 bg-error-soft/40"
        : "border-line bg-surface hover:border-line-strong"
  }`;

/** The run's input (a user message) or final output (the answer). */
function IoCard({
  span,
  which,
  traceId,
  selectedId,
  onSelect,
}: Props & { span: ViewSpan; which: "input" | "output" }) {
  const { payload } = usePayload(traceId, span.id);
  const v = payload?.[which];
  if (payload && (v == null || v === "")) return null;
  return (
    <button
      type="button"
      onClick={() => onSelect(span.id)}
      className={stepCls(selectedId === span.id && which === "output", false)}
    >
      <span className="block text-2xs font-medium uppercase tracking-wider text-faint mb-1">
        {which === "input"
          ? "Input"
          : span.status === "error"
            ? "Ended with an error"
            : "Final output"}
      </span>
      {payload ? (
        <span className="block whitespace-pre-wrap break-words text-sm">{textOf(v, 1200)}</span>
      ) : (
        <span className="block h-4 w-2/3 rounded bg-raised animate-pulse" />
      )}
      {which === "output" && span.errorMessage && (
        <span className="mt-1 block text-xs font-mono text-error">
          {span.errorMessage.split("\n")[0]}
        </span>
      )}
    </button>
  );
}

function LlmStep({ span, traceId, selectedId, onSelect }: Props & { span: ViewSpan }) {
  const { payload } = usePayload(traceId, span.id);
  const out = (payload?.output ?? null) as {
    content?: unknown;
    stop_reason?: string;
    finish_reason?: string;
    message?: { content?: unknown };
  } | null;
  const blocks = Array.isArray(out?.content)
    ? (out?.content as { type?: string; text?: string; name?: string }[])
    : null;
  const text = blocks
    ? blocks
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim()
    : out?.message?.content != null
      ? textOf(out.message.content, 4000)
      : typeof out?.content === "string"
        ? out.content
        : "";
  const thought = blocks?.some((b) => b.type === "thinking" || b.type === "redacted_thinking");
  const calls = blocks?.filter((b) => b.type === "tool_use").map((b) => b.name) ?? [];
  const truncated = out?.stop_reason === "max_tokens" || out?.finish_reason === "length";
  return (
    <button
      type="button"
      onClick={() => onSelect(span.id)}
      className={stepCls(selectedId === span.id, span.status === "error")}
    >
      <span className="flex items-center gap-2 text-xs">
        <span className="size-2 rounded-[2px] bg-llm" aria-hidden />
        <span className="font-medium text-fg">{span.model ?? span.name ?? "LLM"}</span>
        {thought && <span className="text-faint italic">thought first</span>}
        {calls.length > 0 && <span className="text-faint">→ {calls.join(", ")}</span>}
        <Facts span={span} />
      </span>
      {!payload ? (
        <span className="mt-2 block h-4 w-3/4 rounded bg-raised animate-pulse" />
      ) : text ? (
        <span className="mt-1.5 block whitespace-pre-wrap break-words text-sm">{text}</span>
      ) : null}
      {truncated && (
        <span className="mt-1 block text-xs text-warn">Cut off: hit the max tokens limit.</span>
      )}
      {span.errorMessage && (
        <span className="mt-1 block text-xs font-mono text-error">
          {span.errorMessage.split("\n")[0]}
        </span>
      )}
    </button>
  );
}

function ToolStep({ span, traceId, selectedId, onSelect }: Props & { span: ViewSpan }) {
  const { payload } = usePayload(traceId, span.id);
  const err = span.status === "error";
  return (
    <button
      type="button"
      onClick={() => onSelect(span.id)}
      className={stepCls(selectedId === span.id, err)}
    >
      <span className="flex items-center gap-2 text-xs">
        <span
          className={`size-2 rounded-[2px] ${span.type === "retrieval" ? "bg-retrieval" : "bg-tool"}`}
          aria-hidden
        />
        <span className="font-mono text-sm text-fg min-w-0 truncate">
          {span.name ?? span.type}
          <span className="text-muted">({payload ? preview(payload.input, 120) : "…"})</span>
        </span>
        <Facts span={span} />
      </span>
      <span
        className={`mt-1 block font-mono text-xs break-words ${err ? "text-error" : "text-muted"}`}
      >
        {err
          ? `✕ ${span.errorMessage?.split("\n")[0] ?? "failed"}`
          : payload
            ? `← ${preview(payload.output, 220) || "(no output)"}`
            : ""}
      </span>
    </button>
  );
}

/** Readable text for a value: strings as-is, chat-ish shapes flattened, else JSON. */
function textOf(v: unknown, max: number): string {
  let s: string;
  if (typeof v === "string") s = v;
  else if (Array.isArray(v))
    s =
      v
        .map((b) => (typeof b === "string" ? b : ((b as { text?: string })?.text ?? "")))
        .filter(Boolean)
        .join("\n") || JSON.stringify(v);
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const pick = o.message ?? o.answer ?? o.output ?? o.text ?? o.content ?? o.question ?? o.input;
    s = typeof pick === "string" ? pick : JSON.stringify(v, null, 1);
  } else s = String(v ?? "");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
