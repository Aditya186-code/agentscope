import {
  createDb,
  createDbApiKeyResolver,
  KEY_REVOKED_CHANNEL,
  PostgresSpanStore,
} from "@agentscope/db";
import { serve } from "@hono/node-server";
import { Redis } from "ioredis";
import { bearerToken, createApp } from "./app.ts";

const { DATABASE_URL, REDIS_URL, INGEST_PORT = "4000" } = process.env;
if (!DATABASE_URL || !REDIS_URL) {
  throw new Error("DATABASE_URL and REDIS_URL must be set (copy .env.example to .env)");
}

const { db, client: sql } = createDb(DATABASE_URL, { max: 10 });
const redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });

const keys = createDbApiKeyResolver(db);

// Revocations from the dashboard evict the cached key at once (else: ≤ 60 s TTL).
const sub = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
sub.subscribe(KEY_REVOKED_CHANNEL).catch((err) => console.warn("revocation subscribe failed", err));
sub.on("message", (_channel, keyId: string) => keys.evict(keyId));

const app = createApp({
  checks: {
    postgres: async () => (await sql`select 1 as ok`)[0]?.ok === 1,
    redis: async () => (await redis.ping()) === "PONG",
  },
  store: new PostgresSpanStore(db),
  resolveProjectId: (req) => keys.resolve(bearerToken(req)),
});

const port = Number(INGEST_PORT);
serve({ fetch: app.fetch, port }, () => {
  console.log(`ingest listening on http://localhost:${port}`);
});

const shutdown = async () => {
  await Promise.allSettled([sql.end(), redis.quit(), sub.quit()]);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
