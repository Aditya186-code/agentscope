/**
 * The Traces query bar: `status:error model:claude-opus-5-5 cost>0.05 refund` <-> URL filters.
 * Free text (including `input:`/`output:`) becomes `q`, which the store searches.
 * An unknown key or a bad value is ignored while typing, never turned into search text.
 */
import { COMPONENT_RE, RANGES, type RangeKey, type UrlFilters } from "./filters";

/** `skill:pdf`, `mcp:github`, `subagent:Explore`, `tool:Bash` → component filter. */
const COMPONENT_KEYS: Record<string, string> = {
  skill: "skill",
  mcp: "mcp",
  subagent: "agent",
  tool: "tool",
};

/** Keys the bar owns. `from`/`to` stay a chip in the header. */
export const QUERY_KEYS = [
  "status",
  "name",
  "model",
  "tag",
  "user",
  "session",
  "prompt",
  "component",
  "range",
  "cost",
  "dur",
  "q",
] as const;

const ALIAS: Record<string, (typeof QUERY_KEYS)[number]> = {
  status: "status",
  is: "status",
  name: "name",
  agent: "name",
  model: "model",
  tag: "tag",
  user: "user",
  session: "session",
  prompt: "prompt",
  component: "component",
  uses: "component",
  range: "range",
  last: "range",
  cost: "cost",
  dur: "dur",
  duration: "dur",
  time: "dur",
};

const TOKEN = /[^\s":<>=]+(?::|>=?)"[^"]*"?|"[^"]*"?|\S+/g;
const unquote = (s: string) => s.replace(/^"|"$/g, "");

export function parseQuery(text: string): Pick<UrlFilters, (typeof QUERY_KEYS)[number]> {
  const out: Pick<UrlFilters, (typeof QUERY_KEYS)[number]> = {};
  const free: string[] = [];
  for (const tok of text.match(TOKEN) ?? []) {
    const m = /^([a-z]+)(:|>=?)(.*)$/i.exec(tok);
    const kind = m?.[2] === ":" ? COMPONENT_KEYS[(m[1] as string).toLowerCase()] : undefined;
    if (m && kind) {
      const v = unquote(m[3] as string).trim();
      if (v) out.component = `${kind}:${v.slice(0, 190)}`;
      continue;
    }
    const key = m ? ALIAS[(m[1] as string).toLowerCase()] : undefined;
    if (!m || !key) {
      free.push(tok); // plain words, quoted phrases, input:/output: prefixes
      continue;
    }
    const op = m[2] as string;
    const v = unquote(m[3] as string).trim();
    if (!v) continue;
    if (key === "cost" || key === "dur") {
      const n = Number(key === "dur" ? v.replace(/s$/i, "") : v.replace(/^\$/, ""));
      if (op.startsWith(">") && Number.isFinite(n) && n >= 0) out[key] = String(n);
    } else if (op !== ":") {
      // `name>x` makes no sense; drop it.
    } else if (key === "status") {
      const s = v.toLowerCase();
      if (s === "error" || s === "errors" || s === "failed") out.status = "error";
      else if (s === "ok") out.status = "ok";
    } else if (key === "range") {
      if (v in RANGES) out.range = v as RangeKey;
    } else if (key === "component") {
      if (COMPONENT_RE.test(v)) out.component = v.slice(0, 200);
    } else out[key] = v.slice(0, 200);
  }
  const q = free.join(" ").trim();
  if (q) out.q = q.slice(0, 200);
  return out;
}

const quote = (v: string) => (/[\s"]/.test(v) ? `"${v.replace(/"/g, "")}"` : v);

/** The bar's text for a set of filters (inverse of parseQuery). */
export function toQuery(f: UrlFilters): string {
  const parts: string[] = [];
  if (f.status) parts.push(`status:${f.status}`);
  for (const k of ["name", "model", "tag", "user", "session", "prompt", "range"] as const) {
    const v = f[k];
    if (v) parts.push(`${k}:${quote(v)}`);
  }
  if (f.component) {
    const i = f.component.indexOf(":");
    const kind = f.component.slice(0, i);
    parts.push(`${kind === "agent" ? "subagent" : kind}:${quote(f.component.slice(i + 1))}`);
  }
  if (f.cost) parts.push(`cost>${f.cost}`);
  if (f.dur) parts.push(`dur>${f.dur}`);
  if (f.q) parts.push(f.q);
  return parts.join(" ");
}

/** Replaces every bar-owned key with what the text says; keeps from/to. */
export function applyQuery(f: UrlFilters, text: string): UrlFilters {
  const next: UrlFilters = { ...f };
  for (const k of QUERY_KEYS) delete next[k];
  const parsed = parseQuery(text);
  // A preset range and an exact window conflict: the newer intent (typed range) wins.
  if (parsed.range) {
    delete next.from;
    delete next.to;
  }
  return { ...next, ...parsed };
}
