import "server-only";

/**
 * Tiny per-process cache for slow, read-only, per-project queries (e.g. filter facets).
 * Keyed by the caller (always include the project id); entries expire after `ttlMs`.
 * A failed load is not cached.
 */
export function ttlCache<A extends unknown[], T>(
  ttlMs: number,
  key: (...args: A) => string,
  load: (...args: A) => Promise<T>,
  max = 500,
) {
  const hits = new Map<string, { at: number; value: Promise<T> }>();
  return (...args: A): Promise<T> => {
    const k = key(...args);
    const hit = hits.get(k);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = load(...args);
    hits.set(k, { at: Date.now(), value });
    value.catch(() => hits.delete(k));
    if (hits.size > max) hits.delete(hits.keys().next().value as string);
    return value;
  };
}
