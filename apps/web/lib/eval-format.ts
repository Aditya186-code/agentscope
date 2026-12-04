// Client-safe helpers (no zod): used by dialogs and tables in the browser.

/** JSON if it parses, else the raw text (so "where is my order?" needs no quotes). */
export function parseLoose(text: string): unknown {
  const t = text.trim();
  if (t === "") return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return text;
  }
}

/** Pretty text for an editor: strings as-is, everything else as indented JSON. */
export const toEditable = (v: unknown): string =>
  v == null ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 2);

export const fmtScore = (n: number | null | undefined) =>
  n == null ? "—" : `${Math.round(n * 100)}%`;

/** Text colour for a 0–1 score. */
export const scoreTone = (n: number | null | undefined) =>
  n == null ? "text-faint" : n >= 0.999 ? "text-ok" : n <= 0.001 ? "text-error" : "text-warn";

export const fmtDelta = (d: number | null | undefined) =>
  d == null || Math.abs(d) < 1e-9 ? "±0" : `${d > 0 ? "+" : "−"}${Math.round(Math.abs(d) * 100)}`;

/**
 * Auto baseline: each experiment's previous run on the same dataset (by time).
 * Rows may come in any order; experiments without a dataset have no baseline.
 */
export function previousRuns(
  rows: { id: string; datasetId: string | null; createdAt: Date | string }[],
): Map<string, string> {
  const out = new Map<string, string>();
  const sorted = [...rows].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  const last = new Map<string, string>();
  for (const r of sorted) {
    if (!r.datasetId) continue;
    const prev = last.get(r.datasetId);
    if (prev) out.set(r.id, prev);
    last.set(r.datasetId, r.id);
  }
  return out;
}
