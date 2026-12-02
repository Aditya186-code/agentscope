export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function fmtCost(usd: number | string | null | undefined): string {
  if (usd == null) return "—";
  const n = typeof usd === "string" ? Number(usd) : usd;
  if (n === 0) return "$0";
  if (n < 0.0001) return "<$0.0001";
  return `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
}

export function fmtTokens(n: number | null | undefined): string {
  if (!n) return "—";
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function fmtAgo(date: Date | string | null | undefined, now = Date.now()): string {
  if (!date) return "—";
  const s = Math.round((now - new Date(date).getTime()) / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** One-line preview of a trace input, e.g. {question: "..."} → "...". */
export function previewInput(input: unknown, max = 90): string {
  if (input == null) return "";
  let text: string;
  if (typeof input === "string") text = input;
  else if (typeof input === "object" && !Array.isArray(input)) {
    const vals = Object.values(input as Record<string, unknown>);
    text = vals.length === 1 && typeof vals[0] === "string" ? vals[0] : JSON.stringify(input);
  } else text = JSON.stringify(input);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
