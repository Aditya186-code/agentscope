import "server-only";
import { createDb, createSpanStore } from "@agentscope/db";
import { createExplainQueue, createReplayQueue } from "@agentscope/queue";
import { Redis } from "ioredis";
import { ttlCache } from "./ttl-cache";

// Only the connection pool is kept on globalThis (so dev hot reloads don't open new pools).
// The store is rebuilt per module load so code changes to it are picked up.
const g = globalThis as unknown as {
  __asDb?: ReturnType<typeof createDb>;
  __asRedis?: Redis;
  __asReplayQueue?: ReturnType<typeof createReplayQueue>;
  __asExplainQueue?: ReturnType<typeof createExplainQueue>;
};

function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (repo-root .env)");
  return createDb(url, { max: 10 });
}

if (!g.__asDb) g.__asDb = connect();
export const db = g.__asDb.db;
export const store = createSpanStore(db);

/**
 * Filter facets (names, models, tags, users over 30 days) change slowly but cost a full
 * rollup; the traces page re-renders every 5 s, so cache them per project for a minute.
 */
export const traceFacets = ttlCache(
  60_000,
  (projectId: string) => projectId,
  (projectId: string) => store.getTraceFacets(projectId),
);

/** Shared Redis connection (pub/sub notifications, queues). Connects on first use. */
export function redis(): Redis {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set (repo-root .env)");
  g.__asRedis ??= new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  return g.__asRedis;
}

/** Producer for replay jobs (the worker runs them). */
export function replayQueue() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set (repo-root .env)");
  g.__asReplayQueue ??= createReplayQueue(url);
  return g.__asReplayQueue;
}

/** Producer for "why did this fail?" jobs. */
export function explainQueue() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set (repo-root .env)");
  g.__asExplainQueue ??= createExplainQueue(url);
  return g.__asExplainQueue;
}
