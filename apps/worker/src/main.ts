import {
  createClickHouse,
  createDb,
  createSpanStore,
  getProviderKey,
  projects,
  purgeDeletedProjects,
  saveExperiment,
  spanStoreKind,
} from "@agentscope/db";
import { summarize } from "@agentscope/evals";
import {
  EXPERIMENT_QUEUE,
  type ExperimentJob,
  INGEST_QUEUE,
  type IngestJob,
  REPLAY_QUEUE,
  type ReplayJob,
  workerConnection,
} from "@agentscope/queue";
import type { ModelResponse, Request } from "@agentscope/replay";
import Anthropic from "@anthropic-ai/sdk";
import { UnrecoverableError, Worker } from "bullmq";
import { createBatcher } from "./process.ts";
import { runReplayJob } from "./replay.ts";

const { DATABASE_URL, REDIS_URL, WORKER_CONCURRENCY = "64" } = process.env;
if (!DATABASE_URL || !REDIS_URL) {
  throw new Error("DATABASE_URL and REDIS_URL must be set (copy .env.example to .env)");
}

const { db, client: sql } = createDb(DATABASE_URL, { max: 10 });
const store = createSpanStore(db);
const batcher = createBatcher(store);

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

// Replays: re-run an LLM step with the project's own provider key (decrypted here only).
const replayWorker = new Worker<ReplayJob>(
  REPLAY_QUEUE,
  async (job) =>
    runReplayJob(job.data, {
      store,
      modelFor: async (projectId) => {
        const key = await getProviderKey(db, projectId, "anthropic");
        if (!key) return null;
        const client = new Anthropic({
          apiKey: key.apiKey,
          baseURL: key.baseUrl ?? undefined,
          maxRetries: 2,
        });
        // Streaming + finalMessage: no request timeouts on long generations.
        return async (req: Request) => {
          const params = req as never;
          const msg = req.betas
            ? await client.beta.messages.stream(params).finalMessage()
            : await client.messages.stream(params).finalMessage();
          return msg as unknown as ModelResponse;
        };
      },
    }),
  { connection: workerConnection(REDIS_URL), concurrency: 4 },
);
replayWorker.on("completed", (job, r) =>
  console.log(`replay ${job.data.replayTraceId}: ${r.status}${r.reason ? ` (${r.reason})` : ""}`),
);
replayWorker.on("failed", (job, err) => console.warn(`replay ${job?.id} crashed: ${err.message}`));

// Uploaded experiments: compute the summary once here, so list pages read one row.
const experimentWorker = new Worker<ExperimentJob>(
  EXPERIMENT_QUEUE,
  async (job) => {
    const { projectId, upload } = job.data;
    try {
      const summary = summarize(upload.results);
      return await saveExperiment(db, projectId, upload, { ...summary });
    } catch (err) {
      // Project deleted after the upload was accepted: retrying can't help.
      if ((err as { cause?: { code?: string } }).cause?.code === "23503")
        throw new UnrecoverableError(`project ${projectId} no longer exists`);
      throw err;
    }
  },
  { connection: workerConnection(REDIS_URL), concurrency: 4 },
);
experimentWorker.on("completed", (job) =>
  console.log(
    `experiment "${job.data.upload.name}" saved (${job.data.upload.results.length} results)`,
  ),
);
experimentWorker.on("failed", (job, err) =>
  console.warn(`experiment ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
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
  await Promise.all([worker.close(), replayWorker.close(), experimentWorker.close()]);
  await batcher.flush();
  await sql.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
