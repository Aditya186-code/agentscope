"use client";

import { useMemo } from "react";
import { type AgentNode, buildAgentGraph, type GraphSpan } from "@/lib/agent-graph";
import { fmtCost, fmtDuration } from "@/lib/format";

const W = 216;
const H = 92;
const COL_GAP = 72;
const ROW_GAP = 16;
const PAD = 12;

/** Agents of a multi-agent run and who called whom. Click an agent to select its first span. */
export function AgentGraphPanel({
  spans,
  onSelect,
  onClose,
}: {
  spans: GraphSpan[];
  onSelect: (spanId: string) => void;
  onClose: () => void;
}) {
  const graph = useMemo(() => buildAgentGraph(spans), [spans]);

  const pos = useMemo(() => {
    const rows = new Map<number, number>();
    const out = new Map<string, { x: number; y: number }>();
    for (const n of graph.nodes) {
      const row = rows.get(n.level) ?? 0;
      rows.set(n.level, row + 1);
      out.set(n.name, { x: PAD + n.level * (W + COL_GAP), y: PAD + row * (H + ROW_GAP) });
    }
    return out;
  }, [graph]);

  const width = Math.max(...[...pos.values()].map((p) => p.x + W), 0) + PAD;
  const height = Math.max(...[...pos.values()].map((p) => p.y + H), 0) + PAD + 14;

  return (
    <section className="border-b border-line bg-surface" aria-label="Agent graph">
      <div className="flex items-center gap-3 px-4 py-1.5 text-[12px] text-muted">
        <span className="font-medium text-fg">Agents</span>
        <span>
          {graph.nodes.length} agents · {graph.edges.reduce((s, e) => s + e.calls, 0)} handoffs
        </span>
        <span className="text-faint">click an agent to jump to it</span>
        <button type="button" onClick={onClose} className="ml-auto hover:text-fg" title="Close (g)">
          ✕
        </button>
      </div>
      <div className="overflow-auto max-h-[300px] px-2 pb-2">
        <div className="relative" style={{ width, height }}>
          <svg
            className="absolute inset-0 pointer-events-none"
            width={width}
            height={height}
            aria-hidden
          >
            <defs>
              <marker
                id="ag-arrow"
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M0,0 L8,4 L0,8 z" className="fill-faint" />
              </marker>
            </defs>
            {graph.edges.map((e) => {
              const a = pos.get(e.from);
              const b = pos.get(e.to);
              if (!a || !b) return null;
              if (e.from === e.to) {
                const x = a.x + W - 28;
                const y = a.y;
                return (
                  <g key={`${e.from}>${e.to}`}>
                    <path
                      d={`M${x},${y} C${x - 6},${y - 22} ${x + 26},${y - 22} ${x + 18},${y}`}
                      className="stroke-faint fill-none"
                      strokeWidth={1.5}
                      markerEnd="url(#ag-arrow)"
                    />
                    <text x={x + 24} y={y - 12} className="fill-muted text-[10px]">
                      ×{e.calls}
                    </text>
                  </g>
                );
              }
              const forward = b.x > a.x;
              const x1 = forward ? a.x + W : a.x + W / 2;
              const y1 = forward ? a.y + H / 2 : a.y + H;
              const x2 = forward ? b.x : b.x + W / 2;
              const y2 = forward ? b.y + H / 2 : b.y + H;
              const d = forward
                ? `M${x1},${y1} C${x1 + COL_GAP / 2},${y1} ${x2 - COL_GAP / 2},${y2} ${x2 - 2},${y2}`
                : `M${x1},${y1} C${x1},${y1 + 40} ${x2},${y2 + 40} ${x2},${y2 + 2}`;
              const mx = (x1 + x2) / 2;
              const my = forward ? (y1 + y2) / 2 - 4 : Math.max(y1, y2) + 26;
              return (
                <g key={`${e.from}>${e.to}`}>
                  <path
                    d={d}
                    className="stroke-faint fill-none"
                    strokeWidth={1.5}
                    markerEnd="url(#ag-arrow)"
                  />
                  {e.calls > 1 && (
                    <text x={mx} y={my} textAnchor="middle" className="fill-muted text-[10px]">
                      ×{e.calls}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {graph.nodes.map((n) => {
            const p = pos.get(n.name);
            return p ? <Node key={n.name} n={n} x={p.x} y={p.y} onSelect={onSelect} /> : null;
          })}
        </div>
      </div>
    </section>
  );
}

function Node({
  n,
  x,
  y,
  onSelect,
}: {
  n: AgentNode;
  x: number;
  y: number;
  onSelect: (id: string) => void;
}) {
  const tools = n.tools
    .slice(0, 3)
    .map((t) => (t.calls > 1 ? `${t.name} ×${t.calls}` : t.name))
    .join(", ");
  return (
    <button
      type="button"
      onClick={() => onSelect(n.firstSpanId)}
      style={{ left: x, top: y, width: W, height: H }}
      className={`absolute text-left rounded-lg border bg-bg px-2.5 py-1.5 flex flex-col gap-0.5 text-[12px] hover:border-accent ${n.errors ? "border-error" : "border-line"}`}
      title={n.tools.map((t) => `${t.name} ×${t.calls}`).join("\n") || undefined}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <span className="size-2 rounded-full bg-agent shrink-0" aria-hidden />
        <span className="font-medium truncate">{n.name}</span>
        {n.runs > 1 && <span className="text-faint shrink-0">×{n.runs}</span>}
        {n.errors > 0 && (
          <span className="ml-auto text-error shrink-0">
            {n.errors} error{n.errors > 1 ? "s" : ""}
          </span>
        )}
      </span>
      <span className="text-muted font-mono tabular text-[11px]">
        {n.llmCalls} LLM · {n.tools.reduce((s, t) => s + t.calls, 0)} tools ·{" "}
        {fmtCost(n.costUsd || null)}
      </span>
      <span className="text-muted text-[11px] truncate">{tools || "no tools"}</span>
      <span className="text-faint text-[11px] font-mono tabular">{fmtDuration(n.durationMs)}</span>
    </button>
  );
}
