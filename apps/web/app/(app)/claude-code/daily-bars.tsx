import type { DayPoint } from "@/lib/coding";
import { fmtCost } from "@/lib/format";

/**
 * Spend per day as server-rendered SVG bars (no JS). Each bar has a native tooltip;
 * a hidden table carries the same numbers for screen readers.
 */
export function DailyBars({ days }: { days: DayPoint[] }) {
  const max = Math.max(...days.map((d) => d.costUsd), 0.000001);
  const w = 100 / days.length;
  const label = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const total = days.reduce((a, d) => a + d.costUsd, 0);
  return (
    <figure>
      <div className="flex items-baseline justify-between text-xs text-faint mb-2">
        <span>{fmtCost(max)} max/day</span>
        <span>{fmtCost(total)} total</span>
      </div>
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        className="w-full h-32 text-accent"
        role="img"
        aria-label={`Spend per day, ${fmtCost(total)} in total`}
      >
        <line x1="0" y1="40" x2="100" y2="40" className="stroke-line" strokeWidth="0.3" />
        {days.map((d, i) => {
          const h = d.costUsd ? Math.max(0.8, (d.costUsd / max) * 38) : 0.4;
          return (
            <rect
              key={d.day}
              x={i * w + w * 0.15}
              y={40 - h}
              width={w * 0.7}
              height={h}
              rx={0.6}
              className={d.costUsd ? "fill-current" : "fill-line-strong"}
            >
              <title>{`${label(d.day)}: ${fmtCost(d.costUsd)} · ${d.prompts} prompts`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="flex justify-between text-2xs text-faint mt-1 tabular">
        <span>{label(days[0]?.day ?? "")}</span>
        {days.length > 2 && <span>{label(days[Math.floor(days.length / 2)]?.day ?? "")}</span>}
        <span>{label(days.at(-1)?.day ?? "")}</span>
      </div>
      <table className="sr-only">
        <caption>Spend per day</caption>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              <td>{fmtCost(d.costUsd)}</td>
              <td>{d.prompts} prompts</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
