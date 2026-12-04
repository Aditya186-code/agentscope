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

/** Bucket sizes a chart can use (seconds). */
const STEPS = [60, 300, 900, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86_400];

/** The window Home shows: a preset range, or an exact from/to (drag-zoom). */
export interface HomeWindow {
  since: Date;
  until: Date;
  bucketSeconds: number;
  /** Preset key, or null for a custom (zoomed) window. */
  range: OverviewRange | null;
}

/** Smallest step giving at most ~72 buckets (about one bar per 10 px at chart width). */
export function pickBucket(ms: number): number {
  return STEPS.find((s) => ms / (s * 1000) <= 72) ?? 86_400;
}

export function resolveWindow(
  params: Record<string, string | string[] | undefined>,
  now = Date.now(),
): HomeWindow {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const from = Number(one(params.from));
  const to = Number(one(params.to));
  // Custom windows: at least 5 minutes, at most 90 days, not in the future.
  if (Number.isFinite(from) && Number.isFinite(to) && to - from >= 5 * 60_000) {
    const until = Math.min(to, now);
    const since = Math.max(from, until - 90 * 86_400_000);
    if (until > since)
      return {
        since: new Date(since),
        until: new Date(until),
        bucketSeconds: pickBucket(until - since),
        range: null,
      };
  }
  const range = parseOverviewRange(one(params.range));
  const { ms, bucketSeconds } = OVERVIEW_RANGES[range];
  return { since: new Date(now - ms), until: new Date(now), bucketSeconds, range };
}

/** The same-length window just before `w` (for "vs previous period"). */
export function previousWindow(w: HomeWindow): HomeWindow {
  const len = w.until.getTime() - w.since.getTime();
  return { ...w, since: new Date(w.since.getTime() - len), until: new Date(w.since.getTime()) };
}

/**
 * Change vs the previous period as "+12%" / "−8%". `good` says whether the change is
 * an improvement (undefined = neutral, e.g. traffic). Null when there's nothing to compare.
 */
export function delta(
  cur: number | null,
  prev: number | null,
  better: "lower" | "higher" | "neutral",
): { text: string; good?: boolean } | null {
  if (cur == null || prev == null || prev === 0) return null;
  const pct = ((cur - prev) / prev) * 100;
  if (Math.abs(pct) < 0.5) return { text: "±0%" };
  const text = `${pct > 0 ? "+" : "−"}${Math.abs(pct) < 10 ? Math.abs(pct).toFixed(1) : Math.round(Math.abs(pct))}%`;
  if (better === "neutral") return { text };
  return { text, good: better === "lower" ? pct < 0 : pct > 0 };
}

/** Change in percentage points, for rates ("+2.1 pts"). Lower is better. */
export function deltaPts(cur: number | null, prev: number | null) {
  if (cur == null || prev == null) return null;
  const d = cur - prev;
  if (Math.abs(d) < 0.05) return { text: "±0 pts" };
  return { text: `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts`, good: d < 0 };
}
