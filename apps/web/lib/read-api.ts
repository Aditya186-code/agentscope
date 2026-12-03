import "server-only";
import { createDbApiKeyResolver } from "@agentscope/db";
import { db } from "./server";

// Read-scoped keys only (ingest keys can't read). Cached in memory like ingest's resolver.
const g = globalThis as unknown as { __asReadKeys?: ReturnType<typeof createDbApiKeyResolver> };
g.__asReadKeys ??= createDbApiKeyResolver(db, { scope: "read", ttlMs: 30_000 });
const keys = g.__asReadKeys;

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Wraps a read API handler: Bearer read key → projectId, errors → JSON. */
export function readApi<P>(handler: (projectId: string, url: URL, params: P) => Promise<unknown>) {
  return async (req: Request, ctx: { params: Promise<P> }) => {
    const raw = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const projectId = await keys.resolve(raw).catch(() => null);
    if (!projectId)
      return json(
        { error: "unauthorized", hint: "Use a read-only key (Settings → API keys)" },
        401,
      );
    try {
      const body = await handler(projectId, new URL(req.url), await ctx.params);
      return body === null ? json({ error: "not_found" }, 404) : json(body);
    } catch (err) {
      console.warn("read api error", err);
      return json({ error: "internal_error" }, 500);
    }
  };
}

/** Clamp `?limit=`. */
export function limitOf(url: URL, def: number, max: number) {
  const n = Number(url.searchParams.get("limit"));
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : def;
}

/** Truncate big payloads so one huge span can't blow up a response (or an LLM context). */
export function clip(v: unknown, max = 20_000): unknown {
  if (v == null) return v;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s.length <= max) return v;
  return `${s.slice(0, max)}… [truncated ${s.length - max} chars]`;
}
