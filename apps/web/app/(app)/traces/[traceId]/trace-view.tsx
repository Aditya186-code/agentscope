"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buttonClass } from "@/components/ui";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { queueReviewAction } from "../../actions";
import { CopyButton } from "./copy-button";
import { TYPE_COLOR, VIEW_COOKIE, type View } from "./shared";

// Loaded only when someone opens it.
const WhyPanel = dynamic(() => import("./why-panel").then((m) => m.WhyPanel), { ssr: false });
const AgentGraphPanel = dynamic(() => import("./agent-graph").then((m) => m.AgentGraphPanel), {
  ssr: false,
});
// The inspector's code loads right after first paint (its content is fetched anyway).
const Inspector = dynamic(() => import("./inspector").then((m) => m.Inspector), {
  ssr: false,
  loading: () => (
    <aside className="lg:w-[44%] lg:max-w-[640px] shrink-0 bg-surface p-4">
      <div className="h-4 w-1/2 rounded bg-raised animate-pulse" />
    </aside>
  ),
});
const Transcript = dynamic(() => import("./transcript").then((m) => m.Transcript), {
  ssr: false,
  loading: () => <p className="p-6 text-faint text-sm">Loading transcript…</p>,
});

/** Which view the trace opens in; remembered per browser. */

/** Bigger runs open in Tree (the transcript shows at most 300 steps). */
const TRANSCRIPT_MAX = 300;

/** A suggested fix to open in the replay dialog (from "Why did this fail?"). */
export type Fix = { replaySpanId: string; system?: string; model?: string; maxTokens?: number };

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
  initialView,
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
  /** The view this browser last used (cookie). */
  initialView?: View;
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

  // ∑ cost of each span and everything under it (post-order over the tree).
  const subtreeCost = useMemo(() => {
    const out = new Map<string, number>();
    const order: ViewSpan[] = [];
    const stack = [...roots];
    while (stack.length) {
      const s = stack.pop() as ViewSpan;
      order.push(s);
      for (const k of childrenOf.get(s.id) ?? []) stack.push(k);
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const s = order[i] as ViewSpan;
      let c = s.costUsd ?? 0;
      for (const k of childrenOf.get(s.id) ?? []) c += out.get(k.id) ?? 0;
      out.set(s.id, c);
    }
    return out;
  }, [childrenOf, roots]);

  // Transcript by default for agent runs that fit; the last choice wins after that.
  const canTranscript = spans.length <= TRANSCRIPT_MAX;
  const [view, setViewState] = useState<View>(() =>
    !canTranscript ? "tree" : (initialView ?? (roots[0]?.type === "agent" ? "transcript" : "tree")),
  );
  const setView = useCallback((v: View) => {
    setViewState(v);
    // biome-ignore lint/suspicious/noDocumentCookie: tiny UI preference, read on the server
    document.cookie = `${VIEW_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
  }, []);

  // Find in this trace: matches on name / model; Enter (or n) jumps to the next one.
  const [find, setFind] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    const q = find?.trim().toLowerCase();
    if (!q) return null;
    return new Set(
      spans
        .filter((s) => `${s.name ?? ""} ${s.model ?? ""} ${s.type}`.toLowerCase().includes(q))
        .map((s) => s.id),
    );
  }, [find, spans]);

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
  const [vp, setVp] = useState({ top: 0, height: 1200 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-attach when the tree mounts again after Transcript
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setVp({ top: el.scrollTop, height: el.clientHeight }));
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
  }, [view]);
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
  const first = Math.max(0, Math.floor((vp.top - headH) / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((vp.top - headH + vp.height) / ROW_H) + OVERSCAN);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        setView("tree");
        setFind((f) => f ?? "");
        requestAnimationFrame(() => findRef.current?.focus());
        return;
      }
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target as HTMLElement).closest("input,textarea,select")
      )
        return;
      const i = rows.findIndex((r) => r.span.id === selectedId);
      // Next / previous error in reading order (expands nothing: errors inside
      // collapsed parents are skipped, like a search in the visible tree).
      const jumpError = (dir: 1 | -1) => {
        for (let k = 1; k <= rows.length; k++) {
          const r = rows[(i + dir * k + rows.length * k) % rows.length];
          if (r?.span.status === "error") return setSelectedId(r.span.id);
        }
      };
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
      } else if (e.key === "e") jumpError(1);
      else if (e.key === "E") jumpError(-1);
      else if (e.key === "t" && canTranscript) setView(view === "tree" ? "transcript" : "tree");
      else if (e.key === "/") {
        e.preventDefault();
        setView("tree");
        setFind((f) => f ?? "");
        requestAnimationFrame(() => findRef.current?.focus());
      } else if (e.key === "w") setWhy((v) => !v);
      else if (e.key === "g" && agentCount > 1) setGraph((v) => !v);
      else if (e.key === "Escape") router.push("/traces");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selectedId, collapsed, toggle, router, agentCount, canTranscript, view, setView]);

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
    // Phones: the page scrolls as a whole; desktop: header fixed, panes scroll.
    <div className="flex-1 flex flex-col min-h-0 max-lg:overflow-y-auto">
      {/* Trace header */}
      <header className="border-b border-line bg-surface px-5 py-3 flex flex-col gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <Link
            href="/traces"
            className="text-sm text-muted hover:text-fg"
            title="Back to traces (Esc)"
          >
            ← Traces
          </Link>
          <h1 className="text-lg font-semibold tracking-tight truncate min-w-0">
            {root?.name ?? "Trace"}
          </h1>
          {totals.errors > 0 ? (
            <span className="inline-flex items-center h-5 px-1.5 rounded-[5px] bg-error-soft text-error text-2xs font-medium">
              {totals.errors} failed step{totals.errors > 1 ? "s" : ""}
            </span>
          ) : root && root.end == null ? (
            <span className="inline-flex items-center h-5 px-1.5 rounded-[5px] bg-warn-soft text-warn text-2xs font-medium">
              Running
            </span>
          ) : (
            <span className="inline-flex items-center h-5 px-1.5 rounded-[5px] bg-ok-soft text-ok text-2xs font-medium">
              OK
            </span>
          )}
          <div className="ml-auto flex items-center gap-2 shrink-0">
            <ReviewChip traceId={traceId} review={review} />
            {agentCount > 1 && (
              <button
                type="button"
                onClick={() => setGraph((v) => !v)}
                aria-pressed={graph}
                className={buttonClass("secondary", "sm", graph ? "border-accent text-accent" : "")}
                title="Which agent called which, with their LLM calls, tools and cost (g)"
              >
                {agentCount} agents
              </button>
            )}
            <button
              type="button"
              onClick={() => setWhy((v) => !v)}
              className={buttonClass(
                totals.errors > 0 || issues.length > 0 ? "primary" : "secondary",
                "sm",
              )}
              title="Claude reads the run and points at the step that went wrong (w)"
            >
              {totals.errors > 0 || issues.length > 0 ? "Why did this fail?" : "Explain this run"}
            </button>
          </div>
        </div>
        <dl className="flex flex-wrap gap-x-7 gap-y-2">
          <Fact k="Duration" v={fmtDuration(total)} />
          <Fact k="Steps" v={String(spans.length)} />
          <Fact k="Tokens" v={fmtTokens(totals.tokens)} />
          <Fact k="Cost" v={fmtCost(totals.cost)} />
          {root?.userId && <Fact k="User" v={root.userId} />}
          {root?.sessionId && (
            <Fact
              k="Session"
              v={
                <Link
                  href={`/sessions/${encodeURIComponent(root.sessionId)}`}
                  className="hover:text-accent font-mono"
                  title="Open the whole conversation"
                >
                  {root.sessionId.slice(0, 12)}…
                </Link>
              }
            />
          )}
          <Fact
            k="Trace ID"
            v={
              <span className="inline-flex items-center gap-1 font-mono">
                <span className="truncate max-w-[180px]" title={traceId}>
                  {traceId.slice(0, 12)}…
                </span>
                <CopyButton text={traceId} label="Copy trace ID" />
              </span>
            }
          />
        </dl>
        {(issues.length > 0 || scores.length > 0 || feedback.length > 0 || replayOf) && (
          <div className="flex flex-wrap items-center gap-2">
            {issues.map((i) => (
              <Link
                key={i.id}
                href={`/issues/${i.id}`}
                title={i.title}
                className="text-xs h-6 inline-flex items-center px-2 rounded-full bg-error-soft text-error hover:underline max-w-[280px] truncate"
              >
                ⚑ {i.label}
              </Link>
            ))}
            {scores.map((s) => (
              <span
                key={s.rule}
                title={`${s.reason ?? ""}\n(${s.judgedBy === "rule" ? "rule check, no LLM" : s.judgedBy})`.trim()}
                className={`text-xs h-6 inline-flex items-center px-2 rounded-full border tabular ${s.score >= 0.75 ? "border-ok text-ok" : s.score >= 0.5 ? "border-warn text-warn" : "border-error text-error"}`}
              >
                {s.rule} {Math.round(s.score * 100)}%
              </span>
            ))}
            {feedback.length > 0 && <FeedbackChip feedback={feedback} />}
            {replayOf && (
              <Link
                href={`/compare?a=${encodeURIComponent(replayOf)}&b=${encodeURIComponent(traceId)}`}
                className="text-xs text-accent hover:underline"
              >
                Compare with original →
              </Link>
            )}
          </div>
        )}
      </header>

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

      <div className="lg:flex-1 lg:min-h-0 flex flex-col lg:flex-row">
        <div className="lg:flex-1 min-w-0 min-h-0 flex flex-col border-b lg:border-b-0 lg:border-r border-line h-[65vh] shrink-0 lg:h-auto lg:shrink">
          <div className="h-10 shrink-0 px-3 flex items-center gap-2 border-b border-line bg-surface">
            <div
              role="tablist"
              aria-label="View"
              className="inline-flex p-0.5 rounded-control bg-raised border border-line"
            >
              {(["transcript", "tree"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  disabled={v === "transcript" && !canTranscript}
                  title={
                    v === "transcript"
                      ? canTranscript
                        ? "Read the run as a story (t)"
                        : `Transcript shows runs up to ${TRANSCRIPT_MAX} steps`
                      : "Step tree with timeline (t)"
                  }
                  onClick={() => setView(v)}
                  className="h-6 px-2.5 rounded-[5px] text-xs font-medium text-muted hover:text-fg aria-selected:bg-surface aria-selected:text-fg aria-selected:shadow-panel disabled:opacity-40"
                >
                  {v === "transcript" ? "Transcript" : "Tree"}
                </button>
              ))}
            </div>
            {find !== null ? (
              <input
                ref={findRef}
                value={find}
                onChange={(e) => setFind(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setFind(null);
                    e.stopPropagation();
                  } else if (e.key === "Enter" && matches?.size) {
                    const i = rows.findIndex((r) => r.span.id === selectedId);
                    for (let k = 1; k <= rows.length; k++) {
                      const r = rows[(i + (e.shiftKey ? -k : k) + rows.length * k) % rows.length];
                      if (r && matches.has(r.span.id)) {
                        setSelectedId(r.span.id);
                        break;
                      }
                    }
                  }
                }}
                placeholder="Find a step…  (Enter: next, Esc: close)"
                aria-label="Find a step in this trace"
                className="h-7 w-64 px-2 rounded-control border border-line-strong bg-surface text-sm outline-none focus:border-accent"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setView("tree");
                  setFind("");
                  requestAnimationFrame(() => findRef.current?.focus());
                }}
                className={buttonClass("ghost", "sm")}
                title="Find a step (/ or ⌘F)"
              >
                Find
              </button>
            )}
            {matches && (
              <span className="text-xs text-muted tabular">
                {matches.size} match{matches.size === 1 ? "" : "es"}
              </span>
            )}
            <span className="ml-auto text-2xs text-faint hidden xl:block">
              j/k move · e next error · t switch view · w explain
            </span>
          </div>
          {view === "transcript" && canTranscript ? (
            <div className="flex-1 min-h-0 overflow-auto bg-bg">
              <Transcript
                traceId={traceId}
                roots={roots}
                childrenOf={childrenOf}
                subtreeCost={subtreeCost}
                selectedId={selected?.id ?? ""}
                onSelect={setSelectedId}
              />
            </div>
          ) : (
            <div ref={listRef} className="flex-1 min-h-0 overflow-auto">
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
                        isSel
                          ? "bg-accent-soft"
                          : matches?.has(s.id)
                            ? "bg-warn-soft"
                            : "hover:bg-raised"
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
                        <span
                          className={`truncate ${isErr ? "text-error" : ""}`}
                          title={s.name ?? ""}
                        >
                          {label(s)}
                        </span>
                        {s.type === "llm" && s.costUsd != null && (
                          <span className="ml-1 font-mono text-[11px] text-faint tabular shrink-0">
                            {fmtCost(s.costUsd)}
                          </span>
                        )}
                        {hasChildren && (subtreeCost.get(s.id) ?? 0) > 0 && (
                          <span
                            className="ml-1 font-mono text-[11px] text-faint tabular shrink-0"
                            title="Total cost of this step and everything under it"
                          >
                            ∑ {fmtCost(subtreeCost.get(s.id))}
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
          )}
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

/** A labelled fact in the trace header. */
function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs font-medium uppercase tracking-wider text-faint">{k}</dt>
      <dd className="mt-0.5 text-sm font-medium tabular">{v}</dd>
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
