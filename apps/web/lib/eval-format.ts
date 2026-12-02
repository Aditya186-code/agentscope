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
