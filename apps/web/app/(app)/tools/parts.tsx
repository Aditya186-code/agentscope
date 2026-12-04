import type { DayCount } from "@/lib/components";

/**
 * 14 daily bars, server-rendered SVG (no JS): grey = calls that worked, red on top = failed.
 * Empty days are a hairline.
 */
export function CallTrend({ days }: { days: DayCount[] }) {
  const max = Math.max(1, ...days.map((d) => d.calls));
  const calls = days.reduce((a, d) => a + d.calls, 0);
  const errors = days.reduce((a, d) => a + d.errors, 0);
  const w = 7;
  const gap = 1;
  const h = 22;
  return (
    <svg
      width={days.length * (w + gap)}
      height={h}
      role="img"
      aria-label={`${calls} calls, ${errors} failed in the last ${days.length} days`}
    >
      {days.map((d, i) => {
        const total = d.calls ? Math.max(3, (d.calls / max) * h) : 1;
        const bad = d.errors ? Math.max(2, (d.errors / d.calls) * total) : 0;
        const x = i * (w + gap);
        return (
          <g key={d.day}>
            <title>{`${d.day}: ${d.calls} calls${d.errors ? `, ${d.errors} failed` : ""}`}</title>
            <rect
              x={x}
              y={h - total}
              width={w}
              height={total}
              rx={1}
              className={d.calls ? "fill-faint/50" : "fill-line-strong"}
            />
            {bad > 0 && (
              <rect x={x} y={h - total} width={w} height={bad} rx={1} className="fill-error" />
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Failure rate as a thin bar + number: amber below 10 %, red from 10 %. */
export function FailBar({
  errors,
  calls,
  label,
}: {
  errors: number;
  calls: number;
  label: string;
}) {
  const pct = calls ? Math.min(100, (errors / calls) * 100) : 0;
  const bad = pct >= 10;
  return (
    <span className="inline-flex items-center gap-2 justify-end w-full">
      <span className="h-1.5 w-12 rounded-full bg-raised overflow-hidden" aria-hidden>
        <span
          className={`block h-full rounded-full ${bad ? "bg-error" : "bg-warn"}`}
          style={{ width: `${errors ? Math.max(4, pct) : 0}%` }}
        />
      </span>
      <span
        className={`font-mono tabular w-10 text-right ${
          !errors ? "text-faint" : bad ? "text-error" : "text-warn"
        }`}
      >
        {label}
      </span>
    </span>
  );
}
