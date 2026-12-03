import {
  createDb,
  createDbApiKeyResolver,
  getDatasetByName,
  KEY_REVOKED_CHANNEL,
  latestExperiment,
  listDatasetItems,
} from "@agentscope/db";
import { createIngestQueue } from "@agentscope/queue";
import { serve } from "@hono/node-server";
import { Redis } from "ioredis";
import { bearerToken, createApp } from "./app.ts";

const { DATABASE_URL, REDIS_URL, INGEST_PORT = "4000" } = process.env;
if (!DATABASE_URL || !REDIS_URL) {
  throw new Error("DATABASE_URL and REDIS_URL must be set (copy .env.example to .env)");
}

const { db, client: sql } = createDb(DATABASE_URL, { max: 10 });
const ingestQueue = createIngestQueue(REDIS_URL);

const keys = createDbApiKeyResolver(db);
const feedbackKeys = createDbApiKeyResolver(db, { scope: "feedback" });

// Revocations from the dashboard evict the cached key at once (else: ≤ 60 s TTL).
const sub = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
sub.subscribe(KEY_REVOKED_CHANNEL).catch((err) => console.warn("revocation subscribe failed", err));
sub.on("message", (_channel, keyId: string) => {
  keys.evict(keyId);
  feedbackKeys.evict(keyId);
});

const app = createApp({
  checks: {
    postgres: async () => (await sql`select 1 as ok`)[0]?.ok === 1,
    redis: async () => (await ingestQueue.connection.ping()) === "PONG",
  },
  enqueue: ingestQueue.enqueue,
  enqueueExperiment: ingestQueue.enqueueExperiment,
  getBaseline: async (projectId, dataset, branch) => {
    const d = await getDatasetByName(db, projectId, dataset);
    if (!d) return null;
    const e = await latestExperiment(db, projectId, { datasetId: d.id, branch });
    if (!e) return null;
    return {
      id: e.id,
      name: e.name,
      branch: e.branch,
      gitSha: e.gitSha,
      results: e.results.map((r) => ({
        itemId: r.itemId,
        input: r.input,
        expected: r.expected,
        output: r.output,
        error: r.error ?? undefined,
        scores: r.scores,
        costUsd: r.costUsd == null ? undefined : Number(r.costUsd),
        latencyMs: r.latencyMs ?? undefined,
      })),
    };
  },
  getDataset: async (projectId, name) => {
    const d = await getDatasetByName(db, projectId, name);
    if (!d) return null;
    const items = await listDatasetItems(db, projectId, d.id, 100_000);
    return {
      id: d.id,
      name: d.name,
      items: items.map((i) => ({ id: i.id, input: i.input, expected: i.expected })),
    };
  },
  resolveProjectId: (req) => keys.resolve(bearerToken(req)),
  enqueueFeedback: ingestQueue.enqueueFeedback,
  // A feedback key, or a server-side ingest key.
  resolveFeedbackProjectId: async (req) => {
    const token = bearerToken(req);
    return (await feedbackKeys.resolve(token)) ?? (await keys.resolve(token));
  },
});

const port = Number(INGEST_PORT);
serve({ fetch: app.fetch, port }, () => {
  console.log(`ingest listening on http://localhost:${port}`);
});

const shutdown = async () => {
  await Promise.allSettled([sql.end(), ingestQueue.close(), sub.quit()]);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
