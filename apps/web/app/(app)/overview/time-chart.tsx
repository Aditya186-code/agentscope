"use client";

import { useState } from "react";
import { fmtCost, fmtDuration } from "@/lib/format";

/** Server → client props must be serializable, so formats are named, not functions. */
const FORMATS = {
  count: (v: number) =>
    v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k` : `${Math.round(v)}`,
  ms: (v: number) => fmtDuration(v),
  usd: (v: number) => fmtCost(v),
};

function bucketLabel(t: number, bucketSeconds: number, withDate = false) {
  const d = new Date(t);
  const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
  if (bucketSeconds >= 86_400) return date;
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return withDate || bucketSeconds >= 6 * 3600 ? `${date} ${time}` : time;
}

export interface Series {
  label: string;
  /** CSS color, e.g. "var(--accent)". */
  color: string;
  dashed?: boolean;
}

/**
 * Small dependency-free time chart (~2 KB): bars (optionally stacked) or lines.
 * Marks are drawn in a stretched viewBox (strokes stay 2px via
 * non-scaling-stroke); labels and the tooltip are HTML so text never distorts.
 * Hover or focus + ←/→ shows a crosshair and the values for one bucket.
 */
export function TimeChart({
  title,
  kind,
  series,
  times,
  values,
  format: formatName,
  bucketSeconds,
}: {
  title: string;
  kind: "bars" | "lines";
  series: Series[];
  /** Bucket start times (ms). */
  times: number[];
  /** values[seriesIndex][bucketIndex]; null = no data. */
  values: (number | null)[][];
  format: keyof typeof FORMATS;
  bucketSeconds: number;
}) {
  const format = FORMATS[formatName];
  // Show dates once the range spans more than a day (else 24h starts and ends at "08:45").
  const spansDays =
    times.length > 1 &&
    (times.at(-1) as number) - (times[0] as number) >= 86_400_000 - bucketSeconds * 1000;
  const label = (t: number) => bucketLabel(t, bucketSeconds, spansDays);
  const [hover, setHover] = useState<number | null>(null);
  const n = times.length;
  const W = 1000;
  const H = 140;
  const totals = times.map((_, i) =>
    kind === "bars"
      ? series.reduce((s, _x, k) => s + (values[k]?.[i] ?? 0), 0)
      : Math.max(0, ...series.map((_x, k) => values[k]?.[i] ?? 0)),
  );
  const max = Math.max(...totals, 0) || 1;
  const y = (v: number) => H - (v / max) * (H - 6);
  const slot = W / Math.max(n, 1);
  const bw = Math.max(1, slot - Math.min(4, slot * 0.25)); // 2px-ish gap between bars

  const at = hover ?? null;
  const move = (i: number) => setHover(Math.max(0, Math.min(n - 1, i)));

  return (
    <figure className="bg-surface border border-line rounded-lg p-4 flex flex-col gap-3 min-w-0">
      <figcaption className="flex items-center gap-3 text-[12px]">
        <span className="font-medium text-fg">{title}</span>
        {series.length > 1 && (
          <span className="flex gap-3 ml-auto text-muted">
            {series.map((s) => (
              <span key={s.label} className="flex items-center gap-1.5">
                <span
                  className="inline-block w-3 h-[2px]"
                  style={{
                    background: s.dashed ? "transparent" : s.color,
                    borderTop: s.dashed ? `2px dashed ${s.color}` : undefined,
                    height: kind === "bars" ? 8 : 2,
                    borderRadius: 2,
                  }}
                />
                {s.label}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <div className="relative">
        <span className="absolute left-0 -top-1 text-[11px] text-faint tabular">{format(max)}</span>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block w-full h-[140px] outline-none focus-visible:ring-2 ring-accent rounded-sm"
          role="img"
          aria-label={`${title} chart. Use left and right arrow keys to read values.`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so arrow keys can read values (keyboard-first)
          tabIndex={0}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            move(Math.floor(((e.clientX - r.left) / r.width) * n));
          }}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? n - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") move((at ?? n) - 1);
            else if (e.key === "ArrowRight") move((at ?? -1) + 1);
            else return;
            e.preventDefault();
          }}
        >
          <line
            x1="0"
            x2={W}
            y1={H - 0.5}
            y2={H - 0.5}
            stroke="var(--line)"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1="0"
            x2={W}
            y1={y(max / 2)}
            y2={y(max / 2)}
            stroke="var(--line)"
            strokeDasharray="2 4"
            vectorEffect="non-scaling-stroke"
          />
          {kind === "bars"
            ? times.map((t, i) => {
                let base = H;
                return series.map((s, k) => {
                  const v = values[k]?.[i] ?? 0;
                  if (!v) return null;
                  const h = H - y(v);
                  base -= h;
                  return (
                    <rect
                      key={`${t}-${s.label}`}
                      x={i * slot + (slot - bw) / 2}
                      y={base + (k > 0 ? 1 : 0)}
                      width={bw}
                      height={Math.max(1, h - (k > 0 ? 1 : 0))}
                      fill={s.color}
                      opacity={at === null || at === i ? 1 : 0.55}
                    />
                  );
                });
              })
            : series.map((s, k) => {
                let d = "";
                let pen = false;
                values[k]?.forEach((v, i) => {
                  if (v == null) {
                    pen = false;
                    return;
                  }
                  d += `${pen ? "L" : "M"}${i * slot + slot / 2},${y(v)}`;
                  pen = true;
                });
                return (
                  <path
                    key={s.label}
                    d={d}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2}
                    strokeDasharray={s.dashed ? "5 4" : undefined}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
          {at !== null && (
            <line
              x1={at * slot + slot / 2}
              x2={at * slot + slot / 2}
              y1="0"
              y2={H}
              stroke="var(--faint)"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {at !== null && times[at] !== undefined && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 bg-surface border border-line rounded-md shadow-lg px-2.5 py-1.5 text-[11px] whitespace-nowrap"
            style={{ left: `${Math.min(88, Math.max(12, ((at + 0.5) / n) * 100))}%` }}
            role="status"
          >
            <div className="text-faint mb-0.5">{label(times[at] as number)}</div>
            {series.map((s, k) => (
              <div key={s.label} className="flex items-center gap-1.5 tabular">
                <span
                  className="inline-block size-2 rounded-[2px]"
                  style={{ background: s.color }}
                />
                <span className="text-muted">{s.label}</span>
                <span className="ml-auto pl-3 text-fg font-medium">
                  {values[k]?.[at] == null ? "—" : format(values[k]?.[at] as number)}
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="flex justify-between text-[11px] text-faint mt-1 tabular">
          <span>{n ? label(times[0] as number) : ""}</span>
          <span>{n ? label(times[n - 1] as number) : ""}</span>
        </div>
      </div>
    </figure>
  );
}
