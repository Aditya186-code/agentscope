"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { fmtCost, fmtDuration } from "@/lib/format";

/** Server → client props must be serializable, so formats are named, not functions. */
const FORMATS = {
  count: (v: number) =>
    v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k` : `${Math.round(v * 10) / 10}`,
  ms: (v: number) => fmtDuration(v),
  usd: (v: number) => fmtCost(v),
  pct: (v: number) => `${v < 10 && v > 0 ? v.toFixed(1) : Math.round(v)}%`,
};

function bucketLabel(t: number, bucketSeconds: number, withDate: boolean) {
  const d = new Date(t);
  const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
  if (bucketSeconds >= 86_400) return date;
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return withDate ? `${date} ${time}` : time;
}

/** 1, 2, 2.5, 5 × 10^k at or above v: round axis maxima. */
function niceCeil(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

export interface Series {
  label: string;
  /** CSS color, e.g. "var(--accent)". */
  color: string;
  dashed?: boolean;
}

const W = 1000;
const H = 160;

/**
 * Dependency-free time chart: stacked bars or lines, an optional p50–p95 style band,
 * and the previous period as a faint dashed "ghost". Marks are drawn in a stretched
 * viewBox (strokes stay 2px via non-scaling-stroke); text is HTML so it never distorts.
 *
 * - Hover / ←→ keys: crosshair + every series (and the previous period) at that time.
 * - Click a bucket (or Enter): open the runs in that window (`drill`).
 * - Drag across buckets: zoom Home into that window (`zoom`).
 */
export function TimeChart({
  title,
  headline,
  kind,
  series,
  times,
  values,
  ghost,
  band = false,
  format: formatName,
  bucketSeconds,
  drill,
  zoom = false,
}: {
  title: string;
  /** Big number next to the title (e.g. the period total). */
  headline?: string;
  kind: "bars" | "lines";
  series: Series[];
  /** Bucket start times (ms). */
  times: number[];
  /** values[seriesIndex][bucketIndex]; null = no data. */
  values: (number | null)[][];
  /** Previous period, index-aligned with `times` (bars: the stacked total; lines: series 0). */
  ghost?: (number | null)[];
  /** Lines only: fill between series 0 (high) and series 1 (low). */
  band?: boolean;
  format: keyof typeof FORMATS;
  bucketSeconds: number;
  /** Query string for /traces when a bucket is clicked, e.g. "status=error" ("" = all runs). */
  drill?: string;
  zoom?: boolean;
}) {
  const router = useRouter();
  const format = FORMATS[formatName];
  const n = times.length;
  const spansDays =
    n > 1 && (times.at(-1) as number) - (times[0] as number) >= 86_400_000 - bucketSeconds * 1000;
  const label = (t: number) => bucketLabel(t, bucketSeconds, spansDays);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const totals = times.map((_, i) =>
    kind === "bars"
      ? series.reduce((s, _x, k) => s + (values[k]?.[i] ?? 0), 0)
      : Math.max(0, ...series.map((_x, k) => values[k]?.[i] ?? 0)),
  );
  const max = niceCeil(Math.max(...totals, ...(ghost ?? []).map((v) => v ?? 0), 0));
  const y = (v: number) => H - (v / max) * H;
  const slot = W / Math.max(n, 1);
  const bw = Math.max(1, slot - Math.min(4, slot * 0.25));
  const cx = (i: number) => i * slot + slot / 2;

  const idxAt = (clientX: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return 0;
    return Math.max(0, Math.min(n - 1, Math.floor(((clientX - r.left) / r.width) * n)));
  };
  const windowOf = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return `from=${times[lo]}&to=${(times[hi] as number) + bucketSeconds * 1000}`;
  };
  const open = (i: number) => {
    if (drill === undefined || !n) return;
    router.push(`/traces?${drill ? `${drill}&` : ""}${windowOf(i, i)}`);
  };

  const path = (vals: (number | null)[] | undefined) => {
    let d = "";
    let pen = false;
    vals?.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${cx(i)},${y(v)}`;
      pen = true;
    });
    return d;
  };
  const dots = (vals: (number | null)[] | undefined) =>
    (vals ?? [])
      .map((v, i) =>
        v != null && vals?.[i - 1] == null && vals?.[i + 1] == null
          ? `M${cx(i)},${y(v)}L${cx(i)},${y(v)}`
          : "",
      )
      .join("");
  const bandPath = () => {
    const hi = values[0] ?? [];
    const lo = values[1] ?? [];
    const pts = times.map((_, i) => i).filter((i) => hi[i] != null && lo[i] != null);
    if (pts.length < 2) return "";
    const top = pts.map((i, j) => `${j ? "L" : "M"}${cx(i)},${y(hi[i] as number)}`).join("");
    const bottom = [...pts]
      .reverse()
      .map((i) => `L${cx(i)},${y(lo[i] as number)}`)
      .join("");
    return `${top}${bottom}Z`;
  };

  const at = drag ? null : hover;
  const ticks = n > 1 ? [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1] : [0];
  const interactive = drill !== undefined || zoom;

  return (
    <figure className="bg-surface border border-line rounded-panel shadow-panel p-4 flex flex-col gap-3 min-w-0">
      <figcaption className="flex items-baseline gap-3 flex-wrap">
        <span className="text-sm font-semibold">{title}</span>
        {headline && <span className="text-sm text-muted tabular">{headline}</span>}
        <span className="flex gap-3 ml-auto text-xs text-muted">
          {series.length > 1 &&
            series.map((s) => (
              <span key={s.label} className="flex items-center gap-1.5">
                <span
                  className="inline-block w-3 rounded-[2px]"
                  style={{
                    background: s.dashed ? "transparent" : s.color,
                    borderTop: s.dashed ? `2px dashed ${s.color}` : undefined,
                    height: kind === "bars" ? 8 : 2,
                  }}
                />
                {s.label}
              </span>
            ))}
          {ghost && (
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 border-t-2 border-dashed border-faint" />
              Previous period
            </span>
          )}
        </span>
      </figcaption>

      <div className="flex gap-2">
        <div className="relative w-10 shrink-0 text-2xs text-faint tabular text-right" aria-hidden>
          <span className="absolute right-0 -top-1.5">{format(max)}</span>
          <span className="absolute right-0 top-1/2 -translate-y-1/2">{format(max / 2)}</span>
          <span className="absolute right-0 -bottom-1.5">0</span>
        </div>
        <div className="relative flex-1 min-w-0">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className={`block w-full h-[160px] outline-none focus-visible:ring-2 ring-accent rounded-sm select-none touch-none ${interactive ? "cursor-crosshair" : ""}`}
            role="img"
            aria-label={`${title}${headline ? `: ${headline}` : ""}. Arrow keys read values${drill !== undefined ? ", Enter opens those runs" : ""}.`}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so arrow keys can read values (keyboard-first)
            tabIndex={0}
            onPointerDown={(e) => {
              if (!interactive || e.button !== 0) return;
              const i = idxAt(e.clientX);
              setDrag([i, i]);
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const i = idxAt(e.clientX);
              if (drag) setDrag([drag[0], i]);
              else setHover(i);
            }}
            onPointerUp={() => {
              if (!drag) return;
              const [a, b] = drag;
              setDrag(null);
              if (a !== b && zoom) router.push(`/overview?${windowOf(a, b)}`);
              else open(b);
            }}
            onPointerLeave={() => !drag && setHover(null)}
            onFocus={() => setHover((h) => h ?? n - 1)}
            onBlur={() => setHover(null)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setHover(Math.max(0, (at ?? n) - 1));
              else if (e.key === "ArrowRight") setHover(Math.min(n - 1, (at ?? -1) + 1));
              else if (e.key === "Enter" && at !== null) open(at);
              else return;
              e.preventDefault();
            }}
          >
            {[0, 0.5, 1].map((f) => (
              <line
                key={f}
                x1="0"
                x2={W}
                y1={f === 0 ? H - 0.5 : y(max * f)}
                y2={f === 0 ? H - 0.5 : y(max * f)}
                stroke="var(--line)"
                strokeDasharray={f === 0 ? undefined : "2 4"}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {drag && drag[0] !== drag[1] && (
              <rect
                x={Math.min(drag[0], drag[1]) * slot}
                width={(Math.abs(drag[1] - drag[0]) + 1) * slot}
                y="0"
                height={H}
                fill="var(--accent)"
                opacity="0.12"
              />
            )}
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
              : [
                  band && <path key="band" d={bandPath()} fill="var(--accent-soft)" />,
                  ...series.map((s, k) => (
                    <g key={s.label}>
                      <path
                        d={path(values[k])}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={2}
                        strokeDasharray={s.dashed ? "5 4" : undefined}
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      {/* A point with no neighbours draws no line: show it as a dot. */}
                      <path
                        d={dots(values[k])}
                        stroke={s.color}
                        strokeWidth={7}
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  )),
                ]}
            {ghost && (
              <path
                d={path(ghost)}
                fill="none"
                stroke="var(--faint)"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {at !== null && (
              <line
                x1={cx(at)}
                x2={cx(at)}
                y1="0"
                y2={H}
                stroke="var(--muted)"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          {at !== null && times[at] !== undefined && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 bg-surface border border-line rounded-control shadow-pop px-2.5 py-1.5 text-xs whitespace-nowrap"
              style={{ left: `${Math.min(85, Math.max(15, ((at + 0.5) / n) * 100))}%` }}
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
                  <span className="ml-auto pl-4 font-medium">
                    {values[k]?.[at] == null ? "—" : format(values[k]?.[at] as number)}
                  </span>
                </div>
              ))}
              {ghost && (
                <div className="flex items-center gap-1.5 tabular text-muted">
                  <span className="inline-block w-2 border-t-2 border-dashed border-faint" />
                  Previous
                  <span className="ml-auto pl-4">
                    {ghost[at] == null ? "—" : format(ghost[at] as number)}
                  </span>
                </div>
              )}
              {drill !== undefined && (
                <div className="text-faint mt-0.5">Click to open these runs</div>
              )}
            </div>
          )}

          <div className="relative h-4 mt-1 text-2xs text-faint tabular" aria-hidden>
            {ticks.map((i, j) => (
              <span
                key={i}
                className={`absolute whitespace-nowrap ${j === 0 ? "" : j === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2 max-sm:hidden"}`}
                style={{ left: j === 0 ? 0 : `${((i + 0.5) / Math.max(n, 1)) * 100}%` }}
              >
                {times[i] !== undefined ? label(times[i] as number) : ""}
              </span>
            ))}
          </div>
        </div>
      </div>

      <details className="text-xs">
        <summary className="cursor-pointer text-faint hover:text-fg w-fit">Table</summary>
        <div className="mt-2 max-h-56 overflow-auto border border-line rounded-control">
          <table className="w-full tabular">
            <thead className="sticky top-0 bg-raised text-muted">
              <tr>
                <th className="text-left font-medium px-2 py-1">Time</th>
                {series.map((s) => (
                  <th key={s.label} className="text-right font-medium px-2 py-1">
                    {s.label}
                  </th>
                ))}
                {ghost && <th className="text-right font-medium px-2 py-1">Previous</th>}
              </tr>
            </thead>
            <tbody>
              {times.map((t, i) => (
                <tr key={t} className="border-t border-line">
                  <td className="px-2 py-0.5 text-muted">{label(t)}</td>
                  {series.map((s, k) => (
                    <td key={s.label} className="px-2 py-0.5 text-right">
                      {values[k]?.[i] == null ? "—" : format(values[k]?.[i] as number)}
                    </td>
                  ))}
                  {ghost && (
                    <td className="px-2 py-0.5 text-right text-muted">
                      {ghost[i] == null ? "—" : format(ghost[i] as number)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
