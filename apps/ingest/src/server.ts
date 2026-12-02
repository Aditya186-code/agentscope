import { createDb, createDbApiKeyResolver, KEY_REVOKED_CHANNEL } from "@agentscope/db";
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

// Revocations from the dashboard evict the cached key at once (else: ≤ 60 s TTL).
const sub = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
sub.subscribe(KEY_REVOKED_CHANNEL).catch((err) => console.warn("revocation subscribe failed", err));
sub.on("message", (_channel, keyId: string) => keys.evict(keyId));

const app = createApp({
  checks: {
    postgres: async () => (await sql`select 1 as ok`)[0]?.ok === 1,
    redis: async () => (await ingestQueue.connection.ping()) === "PONG",
  },
  enqueue: ingestQueue.enqueue,
  resolveProjectId: (req) => keys.resolve(bearerToken(req)),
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
