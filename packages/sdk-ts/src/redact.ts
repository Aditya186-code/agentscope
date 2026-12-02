import type { Redactor } from "./client.ts";

const DEFAULT_KEYS = [
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "ssn",
  "creditcard",
  "cardnumber",
];

/**
 * A ready-made redactor: masks values under keys that start or end with any of
 * `keys` (case-insensitive, ignoring `_` and `-`, anywhere in the tree), plus
 * every match of `patterns` inside strings. `access_token`, `x-api-key` and
 * `secret_key` are masked; `max_tokens` and `token_count` are not.
 *
 *   new AgentScope({ redact: redactKeys(["email"], { patterns: [/\b\d{16}\b/g] }) })
 */
export function redactKeys(
  keys: string[] = [],
  opts: { patterns?: RegExp[]; replacement?: string; defaults?: boolean } = {},
): Redactor {
  const needles = [...(opts.defaults === false ? [] : DEFAULT_KEYS), ...keys].map(norm);
  const mask = opts.replacement ?? "[redacted]";
  // Always replace every match, even if the caller forgot the `g` flag.
  const patterns = (opts.patterns ?? []).map((re) =>
    re.global ? re : new RegExp(re.source, `${re.flags}g`),
  );
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return patterns.reduce((s, re) => s.replace(re, mask), v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) {
        const nk = norm(k);
        out[k] = needles.some(
          // "token" only as a suffix, so `tokens`/`token_count` (usage numbers) stay visible.
          (n) => nk.endsWith(n) || (n !== "token" && nk.startsWith(n)),
        )
          ? mask
          : walk(val);
      }
      return out;
    }
    return v;
  };
  return (value) => walk(value);
}

const norm = (k: string) => k.toLowerCase().replace(/[-_]/g, "");
