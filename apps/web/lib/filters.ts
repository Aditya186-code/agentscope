import type { TraceFilters } from "@agentscope/db";

/** Time ranges offered in the UI, in ms. */
export const RANGES = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
} as const;
export type RangeKey = keyof typeof RANGES;

/** Filters exactly as they appear in the URL (all strings, all optional). */
export interface UrlFilters {
  q?: string;
  status?: "ok" | "error";
  name?: string;
  model?: string;
  tag?: string;
  user?: string;
  /** Exact session id (set from the Sessions page). */
  session?: string;
  /** Prompt version (from the Prompts page). */
  prompt?: string;
  /** Skill / sub-agent / MCP server / tool used, `kind:name` (from the Tools page). */
  component?: string;
  range?: RangeKey;
  /** USD, e.g. "0.05" */
  cost?: string;
  /** seconds, e.g. "2" */
  dur?: string;
  /** Exact window in epoch ms (from a chart click or zoom); wins over `range`. */
  from?: string;
  to?: string;
}

export const FILTER_KEYS = [
  "q",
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
  "from",
  "to",
] as const;

/** `kind:name` as stored by `componentOf` (packages/db/src/components.ts). */
export const COMPONENT_RE = /^(skill|agent|mcp|tool):./;

type Params = Record<string, string | string[] | undefined>;

const str = (v: string | string[] | undefined) => {
  const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s ? s.slice(0, 200) : undefined;
};
const num = (v: string | undefined) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** Validates URL params. Anything invalid is dropped, never an error. */
export function parseFilters(
  params: Params,
  now = Date.now(),
): { url: UrlFilters; db: TraceFilters } {
  const url: UrlFilters = {};
  const db: TraceFilters = {};

  const q = str(params.q);
  if (q) url.q = db.q = q;
  const status = str(params.status);
  if (status === "ok" || status === "error") url.status = db.status = status;
  for (const k of ["name", "model", "tag"] as const) {
    const v = str(params[k]);
    if (v) url[k] = db[k] = v;
  }
  const user = str(params.user);
  if (user) url.user = db.userId = user;
  const session = str(params.session);
  if (session) url.session = db.sessionId = session;
  const prompt = str(params.prompt);
  if (prompt) url.prompt = db.promptVersion = prompt;
  const component = str(params.component);
  if (component && COMPONENT_RE.test(component)) url.component = db.component = component;
  const range = str(params.range);
  if (range && range in RANGES) {
    url.range = range as RangeKey;
    db.since = new Date(now - RANGES[range as RangeKey]);
  }
  const from = num(str(params.from));
  const to = num(str(params.to));
  if (from !== undefined && to !== undefined && to > from) {
    url.from = String(Math.floor(from));
    url.to = String(Math.floor(to));
    db.since = new Date(from);
    db.until = new Date(to);
    delete url.range;
  }
  const cost = num(str(params.cost));
  if (cost !== undefined) {
    url.cost = String(cost);
    db.minCostUsd = cost;
  }
  const dur = num(str(params.dur));
  if (dur !== undefined) {
    url.dur = String(dur);
    db.minDurationMs = dur * 1000;
  }
  return { url, db };
}

/** Builds `/traces?...` from filters (+ optional cursor), skipping empty values. */
export function tracesHref(filters: UrlFilters, cursor?: string | null): string {
  const sp = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = filters[k];
    if (v) sp.set(k, v);
  }
  if (cursor) sp.set("cursor", cursor);
  const qs = sp.toString();
  return qs ? `/traces?${qs}` : "/traces";
}

export const activeFilterCount = (f: UrlFilters) => FILTER_KEYS.filter((k) => f[k]).length;
