/** Helpers for the sessions (conversation) view. Pure, client-safe. */

const KEYS = [
  "message",
  "question",
  "query",
  "input",
  "prompt",
  "text",
  "content",
  "answer",
  "output",
];

/** Best-effort human text from a trace input/output (strings, {message}, content blocks, JSON text). */
export function messageText(v: unknown, depth = 0): string {
  if (v == null || depth > 4) return "";
  if (typeof v === "string") {
    const s = v.trim();
    if ((s.startsWith("{") || s.startsWith("[")) && s.length < 200_000) {
      try {
        return messageText(JSON.parse(s), depth + 1) || s;
      } catch {
        return s;
      }
    }
    return s;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    const texts = v
      .map((x) =>
        x && typeof x === "object" && "text" in x
          ? String((x as { text: unknown }).text)
          : messageText(x, depth + 1),
      )
      .filter(Boolean);
    return texts.join("\n");
  }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of KEYS)
      if (k in o) {
        const t = messageText(o[k], depth + 1);
        if (t) return t;
      }
    const vals = Object.values(o);
    if (vals.length === 1) return messageText(vals[0], depth + 1);
    return JSON.stringify(o);
  }
  return "";
}

const NEGATIVE =
  /\b(no[,.!]|nope|wrong|incorrect|not what i|that's not|that is not|doesn'?t work|didn'?t (work|help|answer)|still (not|doesn'?t|broken)|i (already|just) (said|told|asked)|you('re| are) not (listening|helping)|useless|again\?)/i;

/**
 * A light signal that the user is unhappy with the previous answer: negative phrasing,
 * or asking nearly the same thing again. Returns why, or null.
 */
export function frustration(text: string, previous?: string): string | null {
  if (!text) return null;
  if (NEGATIVE.test(text)) return "pushback";
  if (previous && similar(text, previous) >= 0.8) return "asked again";
  return null;
}

function words(s: string) {
  return new Set(s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []);
}

/** Jaccard similarity of word sets (0–1). */
export function similar(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/** Session page preferences, remembered in cookies so the server renders them first. */
export const SESSION_VIEW_COOKIE = "as_session_view";
export const SESSION_ORDER_COOKIE = "as_session_order";
export type SessionView = "chat" | "list";
export type SessionOrder = "oldest" | "newest";
export const parseSessionView = (v: unknown): SessionView => (v === "list" ? "list" : "chat");
export const parseSessionOrder = (v: unknown): SessionOrder =>
  v === "newest" ? "newest" : "oldest";
