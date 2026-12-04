"use client";

import { useEffect, useState } from "react";

/** A span's heavy fields, loaded on demand from /api/traces/[id]/spans/[spanId]. */
export interface Payload {
  input: unknown;
  output: unknown;
  attributes: Record<string, string> | null;
}

const cache = new Map<string, Payload>();
const inflight = new Map<string, Promise<Payload>>();

function load(traceId: string, spanId: string): Promise<Payload> {
  const key = `${traceId}/${spanId}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  let p = inflight.get(key);
  if (!p) {
    p = fetch(`/api/traces/${encodeURIComponent(traceId)}/spans/${encodeURIComponent(spanId)}`)
      .then((r) =>
        r.ok ? (r.json() as Promise<Payload>) : Promise.reject(new Error(`HTTP ${r.status}`)),
      )
      .then((v) => {
        cache.set(key, v);
        return v;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

/** Cached, de-duplicated payload for one span. `enabled=false` defers the request. */
export function usePayload(traceId: string, spanId: string, enabled = true) {
  const key = `${traceId}/${spanId}`;
  const [state, setState] = useState<{
    key: string;
    payload: Payload | null;
    error: string | null;
  }>(() => ({ key, payload: cache.get(key) ?? null, error: null }));
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const hit = cache.get(key);
    if (hit) {
      setState({ key, payload: hit, error: null });
      return;
    }
    setState({ key, payload: null, error: null });
    load(traceId, spanId).then(
      (payload) => live && setState({ key, payload, error: null }),
      (e: Error) =>
        live && setState({ key, payload: null, error: `Couldn't load details (${e.message}).` }),
    );
    return () => {
      live = false;
    };
  }, [key, traceId, spanId, enabled]);
  // Ignore a stale result while the next span's request is in flight.
  return state.key === key ? state : { key, payload: cache.get(key) ?? null, error: null };
}

/** One-line preview of a value: `order_id: "4471", qty: 2` for objects, trimmed. */
export function preview(v: unknown, max = 140): string {
  if (v == null) return "";
  let s: string;
  if (typeof v === "string") s = v;
  else if (typeof v === "object" && !Array.isArray(v))
    s = Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${k}: ${typeof x === "string" ? JSON.stringify(x) : JSON.stringify(x)}`)
      .join(", ");
  else s = JSON.stringify(v);
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
