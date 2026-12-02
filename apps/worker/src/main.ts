import {
  createClickHouse,
  createDb,
  createSpanStore,
  projects,
  purgeDeletedProjects,
  spanStoreKind,
} from "@agentscope/db";
import { INGEST_QUEUE, type IngestJob, workerConnection } from "@agentscope/queue";
import { UnrecoverableError, Worker } from "bullmq";
import { createBatcher } from "./process.ts";

const { DATABASE_URL, REDIS_URL, WORKER_CONCURRENCY = "64" } = process.env;
if (!DATABASE_URL || !REDIS_URL) {
  throw new Error("DATABASE_URL and REDIS_URL must be set (copy .env.example to .env)");
}

const { db, client: sql } = createDb(DATABASE_URL, { max: 10 });
const batcher = createBatcher(createSpanStore(db));

// High concurrency is cheap here: jobs mostly wait in the batcher for a shared write.
const worker = new Worker<IngestJob>(
  INGEST_QUEUE,
  async (job) => {
    try {
      return await batcher.add(job.data);
    } catch (err) {
      // Project deleted since the batch was accepted (FK violation): retrying can't help.
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e.code ?? e.cause?.code) === "23503") throw new UnrecoverableError("project gone");
      throw err;
    }
  },
  {
    connection: workerConnection(REDIS_URL),
    concurrency: Number(WORKER_CONCURRENCY),
  },
);

// One summary line per 10 s of activity, not one per job.
let done = 0;
let spans = 0;
let maxLag = 0;
worker.on("completed", (_job, r) => {
  done++;
  spans += r.spans;
  maxLag = Math.max(maxLag, r.lagMs);
});
worker.on("failed", (job, err) =>
  console.warn(`ingest job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
);
setInterval(() => {
  if (!done) return;
  console.log(`worker: ${done} batches, ${spans} spans stored, max lag ${maxLag} ms`);
  done = spans = maxLag = 0;
}, 10_000).unref();

// Deleted projects: remove their spans from ClickHouse (no FK cascade there).
if (spanStoreKind() === "clickhouse") {
  const ch = createClickHouse(process.env.CLICKHOUSE_URL as string);
  const purge = () =>
    purgeDeletedProjects(ch, async () =>
      (await db.select({ id: projects.id }).from(projects)).map((p) => p.id),
    )
      .then((gone) => gone.length && console.log(`purged spans of ${gone.length} deleted projects`))
      .catch((err) => console.warn("purge failed", err));
  setTimeout(purge, 5_000).unref();
  setInterval(purge, 60 * 60_000).unref();
}

console.log(
  `worker consuming "${INGEST_QUEUE}" → ${spanStoreKind()} (concurrency ${WORKER_CONCURRENCY})`,
);

const shutdown = async () => {
  await worker.close();
  await batcher.flush();
  await sql.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
