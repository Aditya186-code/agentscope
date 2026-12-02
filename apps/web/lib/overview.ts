/** Overview ranges: how far back, and the chart bucket size for each. */
export const OVERVIEW_RANGES = {
  "1h": { ms: 60 * 60_000, bucketSeconds: 60, label: "Last hour" },
  "24h": { ms: 24 * 60 * 60_000, bucketSeconds: 60 * 60, label: "Last 24 hours" },
  "7d": { ms: 7 * 24 * 60 * 60_000, bucketSeconds: 6 * 60 * 60, label: "Last 7 days" },
  "30d": { ms: 30 * 24 * 60 * 60_000, bucketSeconds: 24 * 60 * 60, label: "Last 30 days" },
} as const;
export type OverviewRange = keyof typeof OVERVIEW_RANGES;

export function parseOverviewRange(v: unknown): OverviewRange {
  return typeof v === "string" && v in OVERVIEW_RANGES ? (v as OverviewRange) : "24h";
}

/** Share of traces that failed, as a percentage string ("—" when there are none). */
export function errorRate(errors: number, traces: number): string {
  if (!traces) return "—";
  const pct = (errors / traces) * 100;
  return `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`;
}
