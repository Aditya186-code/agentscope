/**
 * Tools page helpers (client-safe, no db imports). A component is `kind:name`, as written
 * by `componentOf` in packages/db/src/components.ts.
 */

export const KINDS = {
  skill: { label: "Skill", plural: "Skills" },
  agent: { label: "Sub-agent", plural: "Sub-agents" },
  mcp: { label: "MCP", plural: "MCP servers" },
  tool: { label: "Tool", plural: "Tools" },
} as const;
export type Kind = keyof typeof KINDS;

export function splitComponent(c: string): { kind: Kind | null; name: string } {
  const i = c.indexOf(":");
  const kind = c.slice(0, i);
  return kind in KINDS ? { kind: kind as Kind, name: c.slice(i + 1) } : { kind: null, name: c };
}

export const parseKind = (v: string | undefined): Kind | undefined =>
  v && v in KINDS ? (v as Kind) : undefined;

/** Tools page windows (the trend is always the last 14 days). */
export const TOOL_RANGES = { "24h": 1, "7d": 7, "30d": 30 } as const;
export type ToolRange = keyof typeof TOOL_RANGES;
export const parseToolRange = (v: string | undefined): ToolRange =>
  v && v in TOOL_RANGES ? (v as ToolRange) : "7d";

export interface DayCount {
  day: string;
  calls: number;
  errors: number;
}

/** `n` UTC days ending today, oldest first; missing days are zero. */
export function fillDays(rows: DayCount[], n: number, now = Date.now()): DayCount[] {
  const by = new Map(rows.map((r) => [r.day, r]));
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  return Array.from({ length: n }, (_, i) => {
    const day = new Date(today - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return by.get(day) ?? { day, calls: 0, errors: 0 };
  });
}

/** Failure rate as a whole percent string ("0%", "<1%", "12%"). */
export function fmtRate(errors: number, calls: number): string {
  if (!calls || !errors) return "0%";
  const p = (errors / calls) * 100;
  return p < 1 ? "<1%" : `${Math.round(p)}%`;
}
