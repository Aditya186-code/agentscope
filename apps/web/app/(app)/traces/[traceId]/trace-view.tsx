"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { queueReviewAction } from "../../actions";

const INSPECTOR_BTN =
  "h-7 px-2.5 rounded-md border border-line hover:border-accent hover:text-accent text-[12px] font-medium";

// Loaded only when someone opens it.
const AddToDatasetDialog = dynamic(
  () => import("./add-to-dataset").then((m) => m.AddToDatasetDialog),
  { ssr: false },
);
const ReplayDialog = dynamic(() => import("./replay-dialog").then((m) => m.ReplayDialog), {
  ssr: false,
});
const WhyPanel = dynamic(() => import("./why-panel").then((m) => m.WhyPanel), { ssr: false });
const AgentGraphPanel = dynamic(() => import("./agent-graph").then((m) => m.AgentGraphPanel), {
  ssr: false,
});

/** A suggested fix to open in the replay dialog (from "Why did this fail?"). */
type Fix = { replaySpanId: string; system?: string; model?: string; maxTokens?: number };

export interface ViewSpan {
  id: string;
  parentId: string | null;
  name: string | null;
  type: string;
  status: string | null;
  errorMessage: string | null;
  start: number | null;
  end: number | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  costUsd: number | null;
  userId: string | null;
  sessionId: string | null;
  tags: string[];
}

/** Row height in px (h-8); the virtualized tree relies on it. */
const ROW_H = 32;
/** Extra rows rendered above/below the viewport. */
const OVERSCAN = 12;

interface Row {
  span: ViewSpan;
  depth: number;
  hasChildren: boolean;
}

interface Payload {
  input: unknown;
  output: unknown;
  attributes: Record<string, string> | null;
}

const TYPE_COLOR: Record<string, string> = {
  agent: "bg-agent",
  llm: "bg-llm",
  tool: "bg-tool",
  retrieval: "bg-retrieval",
  custom: "bg-custom",
};

const tokensOf = (s: ViewSpan) =>
  (s.promptTokens ?? 0) +
  (s.completionTokens ?? 0) +
  (s.cacheReadTokens ?? 0) +
  (s.cacheWriteTokens ?? 0);

/** Short label: LLM spans show the model, everything else its name. */
const label = (s: ViewSpan) =>
  s.type === "llm" && s.model ? `${s.model}` : (s.name ?? "(unnamed)");

export function TraceView({
  traceId,
  spans,
  initialSpanId,
  replayOf,
  issues = [],
  scores = [],
  review = null,
  feedback = [],
  initialWhy = false,
}: {
  traceId: string;
  spans: ViewSpan[];
  initialSpanId: string | null;
  /** Set on replay traces: the trace this one replays. */
  replayOf?: string | null;
  /** Agent Issues detected in this trace. */
  issues?: { id: string; title: string; label: string }[];
  /** End-user feedback (POST /v1/feedback): 0–1 each, newest first. */
  feedback?: { value: number; comment: string | null; user: string }[];
  /** Online scoring results (0–1). */
  scores?: { rule: string; score: number; reason: string | null; judgedBy: string }[];
  /** This run in the review queue: pending, or the verdict it got. */
  review?: {
    status: "pending" | "done";
    verdict: "good" | "bad" | null;
    note: string | null;
  } | null;
  /** Open "Why did this fail?" right away (?why=1, from an issue page). */
  initialWhy?: boolean;
}) {
  const router = useRouter();
  const [why, setWhy] = useState(initialWhy);
  const [graph, setGraph] = useState(false);
  // Worth a graph when more than one agent ran (the root counts as one).
  const agentCount = useMemo(() => {
    const names = new Set<string>();
    for (const s of spans) if (s.type === "agent" || !s.parentId) names.add(s.name ?? "");
    return names.size;
  }, [spans]);
  const [fix, setFix] = useState<Fix | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  // Build the tree once. Spans whose parent is missing become roots.
  const { childrenOf, roots, t0, total } = useMemo(() => {
    const ids = new Set(spans.map((s) => s.id));
    const childrenOf = new Map<string, ViewSpan[]>();
    const roots: ViewSpan[] = [];
    for (const s of spans) {
      if (s.parentId && ids.has(s.parentId)) {
        const list = childrenOf.get(s.parentId) ?? [];
        list.push(s);
        childrenOf.set(s.parentId, list);
      } else roots.push(s);
    }
    // Loops, not Math.min(...array): spread hits the argument limit on huge traces.
    let t0 = Number.POSITIVE_INFINITY;
    let t1 = Number.NEGATIVE_INFINITY;
    for (const s of spans) {
      if (s.start != null) t0 = Math.min(t0, s.start);
      const e = s.end ?? s.start;
      if (e != null) t1 = Math.max(t1, e);
    }
    if (!Number.isFinite(t0)) t0 = 0;
    if (!Number.isFinite(t1)) t1 = t0;
    return { childrenOf, roots, t0, total: Math.max(t1 - t0, 1) };
  }, [spans]);

  const rows = useMemo(() => {
    // Iterative depth-first walk: deep traces can't overflow the stack.
    const out: Row[] = [];
    const stack: [ViewSpan, number][] = roots.map((r) => [r, 0] as [ViewSpan, number]).reverse();
    while (stack.length) {
      const [s, depth] = stack.pop() as [ViewSpan, number];
      const kids = childrenOf.get(s.id) ?? [];
      out.push({ span: s, depth, hasChildren: kids.length > 0 });
      if (!collapsed.has(s.id))
        for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i] as ViewSpan, depth + 1]);
    }
    return out;
  }, [childrenOf, roots, collapsed]);

  const root = roots[0];
  const [selectedId, setSelectedId] = useState<string>(
    initialSpanId && spans.some((s) => s.id === initialSpanId) ? initialSpanId : (root?.id ?? ""),
  );
  const selected = spans.find((s) => s.id === selectedId) ?? root;

  // Keep the URL shareable without re-rendering on the server.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("span", selectedId);
    window.history.replaceState(null, "", url);
  }, [selectedId]);

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  // Virtualized list: only rows in (or near) the viewport are rendered, so a
  // 10k-span trace opens and navigates as fast as a small one. Rows are ROW_H tall.
  const listRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 1200 });
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);
  const selectedIndex = rows.findIndex((r) => r.span.id === selectedId);
  useEffect(() => {
    const el = listRef.current;
    if (!el || selectedIndex < 0) return;
    const head = headRef.current?.offsetHeight ?? 0;
    const top = head + selectedIndex * ROW_H;
    if (top - head < el.scrollTop) el.scrollTop = top - head;
    else if (top + ROW_H > el.scrollTop + el.clientHeight)
      el.scrollTop = top + ROW_H - el.clientHeight;
  }, [selectedIndex]);
  const headH = headRef.current?.offsetHeight ?? 33;
  const first = Math.max(0, Math.floor((view.top - headH) / ROW_H) - OVERSCAN);
  const last = Math.min(
    rows.length,
    Math.ceil((view.top - headH + view.height) / ROW_H) + OVERSCAN,
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target as HTMLElement).closest("input,textarea,select")
      )
        return;
      const i = rows.findIndex((r) => r.span.id === selectedId);
      const move = (d: number) => {
        const r = rows[Math.max(0, Math.min(rows.length - 1, i + d))];
        if (r) setSelectedId(r.span.id);
      };
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        move(1);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        move(-1);
      } else if (e.key === "ArrowLeft" || e.key === "h") {
        if (!collapsed.has(selectedId) && rows[i]?.hasChildren) toggle(selectedId);
      } else if (e.key === "ArrowRight" || e.key === "l") {
        if (collapsed.has(selectedId)) toggle(selectedId);
      } else if (e.key === "w") setWhy((v) => !v);
      else if (e.key === "g" && agentCount > 1) setGraph((v) => !v);
      else if (e.key === "Escape") router.push("/traces");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selectedId, collapsed, toggle, router, agentCount]);

  const totals = useMemo(() => {
    let tokens = 0;
    let cost = 0;
    let hasCost = false;
    let errors = 0;
    for (const s of spans) {
      tokens += tokensOf(s);
      if (s.costUsd != null) {
        cost += s.costUsd;
        hasCost = true;
      }
      if (s.status === "error") errors++;
    }
    return { tokens, cost: hasCost ? cost : null, errors };
  }, [spans]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Trace header */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 border-b border-line bg-surface">
        <Link href="/traces" className="text-muted hover:text-fg" title="Back to traces (Esc)">
          ← Traces
        </Link>
        <h1 className="font-semibold text-[14px]">{root?.name ?? "Trace"}</h1>
        {totals.errors > 0 ? (
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full border border-error text-error">
            {totals.errors} error{totals.errors > 1 ? "s" : ""}
          </span>
        ) : (
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full border border-ok text-ok">
            ok
          </span>
        )}
        <Stat k="duration" v={fmtDuration(total)} />
        <Stat k="spans" v={String(spans.length)} />
        <Stat k="tokens" v={fmtTokens(totals.tokens)} />
        <Stat k="cost" v={fmtCost(totals.cost)} />
        {root?.userId && <Stat k="user" v={root.userId} />}
        {root?.sessionId && (
          <Link
            href={`/sessions/${encodeURIComponent(root.sessionId)}`}
            className="text-[12px] text-muted hover:text-accent"
            title="Open the whole conversation"
          >
            <span className="text-faint">session</span>{" "}
            <span className="font-mono">{root.sessionId.slice(0, 16)}</span>
          </Link>
        )}
        {agentCount > 1 && (
          <button
            type="button"
            onClick={() => setGraph((v) => !v)}
            aria-pressed={graph}
            className={`h-6 px-2 rounded-md border text-[12px] ${graph ? "border-accent text-accent" : "border-line hover:border-accent hover:text-accent"}`}
            title="Which agent called which, with their LLM calls, tools and cost (g)"
          >
            {agentCount} agents
          </button>
        )}
        <button
          type="button"
          onClick={() => setWhy((v) => !v)}
          className="h-6 px-2 rounded-md border border-line hover:border-accent hover:text-accent text-[12px]"
          title="Claude reads the run and points at the step that went wrong (w)"
        >
          {totals.errors > 0 || issues.length > 0 ? "Why did this fail?" : "Explain this run"}
        </button>
        {issues.map((i) => (
          <Link
            key={i.id}
            href={`/issues/${i.id}`}
            title={i.title}
            className="text-[11px] px-2 py-0.5 rounded-full bg-error-soft text-error hover:underline max-w-[240px] truncate"
          >
            ⚑ {i.label}
          </Link>
        ))}
        {scores.map((s) => (
          <span
            key={s.rule}
            title={`${s.reason ?? ""}\n(${s.judgedBy === "rule" ? "rule check, no LLM" : s.judgedBy})`.trim()}
            className={`text-[11px] px-2 py-0.5 rounded-full border tabular ${s.score >= 0.75 ? "border-ok text-ok" : s.score >= 0.5 ? "border-warn text-warn" : "border-error text-error"}`}
          >
            {s.rule} {Math.round(s.score * 100)}%
          </span>
        ))}
        {feedback.length > 0 && <FeedbackChip feedback={feedback} />}
        <ReviewChip traceId={traceId} review={review} />
        {replayOf && (
          <Link
            href={`/compare?a=${encodeURIComponent(replayOf)}&b=${encodeURIComponent(traceId)}`}
            className="text-accent hover:underline text-[12px]"
          >
            Compare with original →
          </Link>
        )}
        <span
          className="ml-auto font-mono text-[11px] text-faint truncate max-w-[220px]"
          title={traceId}
        >
          {traceId}
        </span>
      </div>

      {graph && (
        <AgentGraphPanel spans={spans} onSelect={setSelectedId} onClose={() => setGraph(false)} />
      )}

      {why && (
        <WhyPanel
          traceId={traceId}
          spanName={(id) => spans.find((s) => s.id === id)?.name ?? null}
          onSelect={setSelectedId}
          onReplay={(f) => {
            setSelectedId(f.replaySpanId);
            setFix(f);
          }}
          onClose={() => setWhy(false)}
        />
      )}

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Span tree + waterfall */}
        <div
          ref={listRef}
          className="lg:flex-1 min-w-0 overflow-auto border-b lg:border-b-0 lg:border-r border-line max-h-[50vh] lg:max-h-none"
        >
          <div className="min-w-[620px]">
            <div
              ref={headRef}
              className="grid grid-cols-[minmax(220px,38%)_1fr_84px] gap-3 px-4 py-2 text-[11px] uppercase tracking-wider text-faint sticky top-0 bg-bg z-10 border-b border-line"
            >
              <span>Span</span>
              <span className="flex justify-between font-mono normal-case tracking-normal">
                <span>0</span>
                <span>{fmtDuration(total / 2)}</span>
                <span>{fmtDuration(total)}</span>
              </span>
              <span className="text-right">Time</span>
            </div>
            <div style={{ height: first * ROW_H }} aria-hidden />
            {rows.slice(first, last).map(({ span: s, depth, hasChildren }) => {
              const left = s.start != null ? ((s.start - t0) / total) * 100 : 0;
              const dur = s.start != null && s.end != null ? s.end - s.start : null;
              const width = dur != null ? Math.max((dur / total) * 100, 0.4) : 0.4;
              const isSel = s.id === selected?.id;
              const isErr = s.status === "error";
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: rows are driven by the global j/k/arrow handler
                <div
                  key={s.id}
                  data-id={s.id}
                  onClick={() => setSelectedId(s.id)}
                  className={`grid grid-cols-[minmax(220px,38%)_1fr_84px] gap-3 items-center px-4 h-8 cursor-default border-b border-line/60 ${
                    isSel ? "bg-accent-soft" : "hover:bg-raised"
                  }`}
                >
                  <span
                    className="flex items-center gap-1.5 min-w-0"
                    style={{ paddingLeft: depth * 14 }}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(s.id);
                        }}
                        className="size-4 grid place-items-center text-faint hover:text-fg"
                        aria-label={collapsed.has(s.id) ? "Expand" : "Collapse"}
                      >
                        {collapsed.has(s.id) ? "▸" : "▾"}
                      </button>
                    ) : (
                      <span className="size-4" />
                    )}
                    <span
                      className={`size-2 rounded-[2px] shrink-0 ${TYPE_COLOR[s.type] ?? "bg-custom"}`}
                    />
                    <span className={`truncate ${isErr ? "text-error" : ""}`} title={s.name ?? ""}>
                      {label(s)}
                    </span>
                    {s.type === "llm" && s.costUsd != null && (
                      <span className="ml-1 font-mono text-[11px] text-faint tabular shrink-0">
                        {fmtCost(s.costUsd)}
                      </span>
                    )}
                  </span>
                  <span className="relative h-3">
                    <span
                      className={`absolute top-0 h-3 rounded-[2px] ${isErr ? "bg-error" : (TYPE_COLOR[s.type] ?? "bg-custom")} ${
                        s.end == null ? "opacity-50" : ""
                      }`}
                      style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                    />
                  </span>
                  <span className="text-right font-mono tabular text-muted text-[12px]">
                    {fmtDuration(dur)}
                  </span>
                </div>
              );
            })}
            <div style={{ height: (rows.length - last) * ROW_H }} aria-hidden />
          </div>
        </div>

        {/* Inspector */}
        {selected && (
          <Inspector
            traceId={traceId}
            span={selected}
            fix={fix?.replaySpanId === selected.id ? fix : null}
            onFixUsed={() => setFix(null)}
          />
        )}
      </div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <span className="font-mono text-[12px] text-faint tabular">
      {k} <span className="text-fg">{v}</span>
    </span>
  );
}

const payloadCache = new Map<string, Payload>();

function Inspector({
  traceId,
  span,
  fix,
  onFixUsed,
}: {
  traceId: string;
  span: ViewSpan;
  /** A suggested fix for this span: opens the replay dialog pre-filled. */
  fix: Fix | null;
  onFixUsed: () => void;
}) {
  const key = `${traceId}/${span.id}`;
  const [payload, setPayload] = useState<Payload | null>(payloadCache.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const cached = payloadCache.get(key);
    if (cached) {
      setPayload(cached);
      return;
    }
    setPayload(null);
    setError(null);
    const ctrl = new AbortController();
    fetch(`/api/traces/${encodeURIComponent(traceId)}/spans/${encodeURIComponent(span.id)}`, {
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((p: Payload) => {
        payloadCache.set(key, p);
        setPayload(p);
      })
      .catch(
        (e: Error) =>
          e.name !== "AbortError" && setError(`Couldn't load span details (${e.message}).`),
      );
    return () => ctrl.abort();
  }, [key, traceId, span.id]);

  const dur = span.start != null && span.end != null ? span.end - span.start : null;
  const isLlm = span.type === "llm";

  return (
    <aside className="lg:w-[44%] lg:max-w-[640px] shrink-0 min-w-0 overflow-auto bg-surface">
      <div className="px-4 py-3 border-b border-line flex flex-col gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`size-2.5 rounded-[2px] shrink-0 ${TYPE_COLOR[span.type] ?? "bg-custom"}`}
          />
          <h2 className="font-semibold text-[14px] truncate">{span.name ?? "(unnamed)"}</h2>
          <span className="text-[11px] font-mono text-faint uppercase">{span.type}</span>
          {span.status === "error" && (
            <span className="text-[11px] font-mono text-error">error</span>
          )}
          {payload && (
            <span className="ml-auto flex gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAdding(true)}
                className={INSPECTOR_BTN}
                title="Save this step's input and output as a test case"
              >
                + Dataset
              </button>
              {isLlm && span.end != null && (
                <button
                  type="button"
                  onClick={() => setReplaying(true)}
                  className={INSPECTOR_BTN}
                  title="Edit the prompt or model and re-run from this step"
                >
                  ↻ Replay from here
                </button>
              )}
            </span>
          )}
        </div>
        {adding && payload && (
          <AddToDatasetDialog
            traceId={traceId}
            spanId={span.id}
            spanType={span.type}
            input={payload.input}
            output={payload.output}
            onClose={() => setAdding(false)}
          />
        )}
        {(replaying || fix) && payload && (
          <ReplayDialog
            traceId={traceId}
            spanId={span.id}
            input={payload.input}
            initial={fix ?? undefined}
            onClose={() => {
              setReplaying(false);
              onFixUsed();
            }}
          />
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
          <Meta k="Duration" v={fmtDuration(dur)} />
          {span.model && <Meta k="Model" v={span.model} />}
          {isLlm && (
            <Meta
              k="Tokens"
              v={`${span.promptTokens ?? 0} in · ${span.completionTokens ?? 0} out${
                span.cacheReadTokens ? ` · ${span.cacheReadTokens} cache read` : ""
              }${span.cacheWriteTokens ? ` · ${span.cacheWriteTokens} cache write` : ""}`}
            />
          )}
          {span.costUsd != null && <Meta k="Cost" v={fmtCost(span.costUsd)} />}
          {span.start != null && <Meta k="Started" v={new Date(span.start).toLocaleTimeString()} />}
        </dl>
        {span.errorMessage && <ErrorBox message={span.errorMessage} />}
      </div>

      <div className="px-4 py-3 flex flex-col gap-4">
        {error && <p className="text-error text-[12px]">{error}</p>}
        {!payload && !error && <p className="text-faint text-[12px]">Loading input and output…</p>}
        {payload && (
          <>
            {isLlm && (
              <label className="flex items-center gap-2 text-[12px] text-muted self-end">
                <input
                  id="raw-json"
                  type="checkbox"
                  checked={raw}
                  onChange={(e) => setRaw(e.target.checked)}
                />
                Raw JSON
              </label>
            )}
            <Section title="Input">
              {isLlm && !raw ? <LlmInput value={payload.input} /> : <Json value={payload.input} />}
            </Section>
            <Section title="Output">
              {isLlm && !raw ? (
                <LlmOutput value={payload.output} />
              ) : (
                <Json value={payload.output} />
              )}
            </Section>
            {payload.attributes && Object.keys(payload.attributes).length > 0 && (
              <Section title="Attributes">
                <Json value={payload.attributes} />
              </Section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

function Meta({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-faint">{k}</dt>
      <dd className="font-mono tabular break-all">{v}</dd>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 min-w-0">
      <h3 className="text-[11px] uppercase tracking-wider text-faint">{title}</h3>
      {children}
    </section>
  );
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <p className="text-faint text-[12px]">None</p>;
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (
    <pre className="font-mono text-[12px] leading-relaxed bg-raised rounded-md p-3 whitespace-pre-wrap break-words max-h-[480px] overflow-auto">
      {text}
    </pre>
  );
}

type Block = {
  type?: string;
  text?: string;
  name?: string;
  input?: unknown;
  content?: unknown;
  is_error?: boolean;
};

function blocksOf(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
}

function BlockView({ b }: { b: Block }) {
  switch (b.type) {
    case "text":
      return <p className="whitespace-pre-wrap break-words">{b.text}</p>;
    case "tool_use":
      return (
        <p className="font-mono text-[12px] text-tool break-words">
          → {b.name}({JSON.stringify(b.input)})
        </p>
      );
    case "tool_result": {
      const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
      return (
        <p
          className={`font-mono text-[12px] break-words ${b.is_error ? "text-error" : "text-muted"}`}
        >
          ← {b.is_error ? "error: " : ""}
          {text.length > 400 ? `${text.slice(0, 400)}…` : text}
        </p>
      );
    }
    case "thinking":
    case "redacted_thinking":
      return <p className="text-faint text-[12px] italic">(thinking)</p>;
    default:
      return <p className="font-mono text-[12px] text-faint">[{b.type ?? "block"}]</p>;
  }
}

function Message({ who, content }: { who: string; content: unknown }) {
  const blocks = blocksOf(content);
  return (
    <div className="flex flex-col gap-1 border-l-2 border-line pl-3">
      <span className="text-[11px] uppercase tracking-wider text-faint">{who}</span>
      {blocks.length === 0 ? (
        <p className="text-faint">(empty)</p>
      ) : (
        // biome-ignore lint/suspicious/noArrayIndexKey: static, never reordered
        blocks.map((b, i) => <BlockView key={i} b={b} />)
      )}
    </div>
  );
}

function LlmInput({ value }: { value: unknown }) {
  const v = (value ?? {}) as {
    system?: unknown;
    messages?: Array<{ role: string; content: unknown }>;
    tools?: Array<{ name?: string }>;
  };
  if (!Array.isArray(v.messages)) return <Json value={value} />;
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      {v.system != null && <Message who="system" content={v.system} />}
      {v.messages.map((m, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: messages have no ids and never reorder
        <Message key={i} who={m.role} content={m.content} />
      ))}
      {Array.isArray(v.tools) && v.tools.length > 0 && (
        <p className="text-[12px] text-faint">
          Tools available:{" "}
          <span className="font-mono">{v.tools.map((t) => t.name).join(", ")}</span>
        </p>
      )}
    </div>
  );
}

function LlmOutput({ value }: { value: unknown }) {
  const v = (value ?? {}) as { content?: unknown; stop_reason?: string };
  if (v.content === undefined) return <Json value={value} />;
  return (
    <div className="flex flex-col gap-2 text-[13px]">
      <Message who="assistant" content={v.content} />
      {v.stop_reason && (
        <p className="text-[12px] text-faint">
          Stop reason: <span className="font-mono">{v.stop_reason}</span>
        </p>
      )}
    </div>
  );
}

/** First line is the error; the rest (stack frames from the SDK) is muted and collapsible. */
function ErrorBox({ message }: { message: string }) {
  const [head, ...frames] = message.split("\n");
  return (
    <div className="text-[12px] font-mono bg-error-soft rounded-md px-3 py-2 break-words">
      <div className="text-error">{head}</div>
      {frames.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-faint text-[11px] select-none">
            {frames.length} stack frames
          </summary>
          <pre className="mt-1 whitespace-pre-wrap text-muted text-[11px] leading-relaxed">
            {frames.join("\n")}
          </pre>
        </details>
      )}
    </div>
  );
}

/** "Review later" → queued; reviewed runs show their verdict. */
function ReviewChip({
  traceId,
  review,
}: {
  traceId: string;
  review: {
    status: "pending" | "done";
    verdict: "good" | "bad" | null;
    note: string | null;
  } | null;
}) {
  const [queued, setQueued] = useState(review?.status === "pending");
  const [busy, setBusy] = useState(false);
  if (review?.status === "done")
    return (
      <Link
        href="/review"
        title={review.note ?? undefined}
        className={`text-[11px] px-2 py-0.5 rounded-full border ${review.verdict === "good" ? "border-ok text-ok" : "border-error text-error"}`}
      >
        Reviewed: {review.verdict}
      </Link>
    );
  if (queued)
    return (
      <Link href="/review" className="text-[12px] text-muted hover:text-accent">
        In review queue →
      </Link>
    );
  return (
    <button
      type="button"
      disabled={busy}
      className="text-[12px] text-muted hover:text-accent"
      onClick={async () => {
        setBusy(true);
        const res = await queueReviewAction(traceId).catch(() => ({ ok: false }));
        setBusy(false);
        if (res.ok) setQueued(true);
      }}
    >
      Review later
    </button>
  );
}

/** "👍 2 👎 1" from end users; the comments show on hover. */
function FeedbackChip({
  feedback,
}: {
  feedback: { value: number; comment: string | null; user: string }[];
}) {
  const up = feedback.filter((f) => f.value >= 0.5).length;
  const down = feedback.length - up;
  const notes = feedback
    .filter((f) => f.comment)
    .slice(0, 5)
    .map((f) => `${f.value >= 0.5 ? "👍" : "👎"} ${f.user || "anonymous"}: ${f.comment}`);
  return (
    <span
      id="trace-feedback"
      title={["User feedback", ...notes].join("\n")}
      className={`text-[11px] px-2 py-0.5 rounded-full border tabular ${down ? "border-error text-error" : "border-ok text-ok"}`}
    >
      {up ? `👍 ${up}` : ""}
      {up && down ? " " : ""}
      {down ? `👎 ${down}` : ""}
    </span>
  );
}
