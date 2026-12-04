/** Claude Code page helpers (client-safe, no db imports). */

export const CODING_RANGES = { "24h": 1, "7d": 7, "30d": 30 } as const;
export type CodingRange = keyof typeof CODING_RANGES;
export const parseCodingRange = (v: string | undefined): CodingRange =>
  v && v in CODING_RANGES ? (v as CodingRange) : "7d";

export interface DayPoint {
  day: string;
  costUsd: number;
  prompts: number;
}

/** One point per UTC day for the last `n` days (oldest first); missing days are zero. */
export function fillDaily(
  rows: { key: string; costUsd: number; prompts: number }[],
  n: number,
  now = Date.now(),
): DayPoint[] {
  const by = new Map(rows.map((r) => [r.key, r]));
  const today = Math.floor(now / 86_400_000) * 86_400_000;
  return Array.from({ length: n }, (_, i) => {
    const day = new Date(today - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    const r = by.get(day);
    return { day, costUsd: r?.costUsd ?? 0, prompts: r?.prompts ?? 0 };
  });
}

/** Long durations for totals: "45 s", "12 min", "3 h 05 min". */
export function fmtSpan(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/** "+12%" / "−8%" vs the previous window; null when there is nothing to compare. */
export function pctChange(cur: number, prev: number): string | null {
  if (!prev) return null;
  const p = Math.round(((cur - prev) / prev) * 100);
  return `${p > 0 ? "+" : p < 0 ? "−" : "±"}${Math.abs(p)}%`;
}

/** Setup hints from what the data is missing. */
export function setupTips(o: {
  users: string[];
  repos: number;
  unnamed: boolean;
}): { id: string; text: string; env: string }[] {
  const tips: { id: string; text: string; env: string }[] = [];
  if (o.users.length > 0 && o.users.every((u) => !u.includes("@")))
    tips.push({
      id: "email",
      text: "Developers show as anonymous ids. Sign in to Claude Code with your work account, or name people yourself:",
      env: "OTEL_RESOURCE_ATTRIBUTES=user.email=you@company.com",
    });
  if (o.repos === 0)
    tips.push({
      id: "repo",
      text: "No repos yet. Let Claude Code send the git remote, or set it yourself:",
      env: "OTEL_METRICS_INCLUDE_REPOSITORY=1   # or OTEL_RESOURCE_ATTRIBUTES=repo=acme/api",
    });
  if (o.unnamed)
    tips.push({
      id: "names",
      text: "Some skills or sub-agents are unnamed. Turn on tool details:",
      env: "OTEL_LOG_TOOL_DETAILS=1",
    });
  return tips;
}
