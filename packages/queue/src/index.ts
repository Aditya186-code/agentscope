import type { IngestEvent } from "@agentscope/schema";
import { Queue, type QueueOptions } from "bullmq";
import { Redis } from "ioredis";

export const INGEST_QUEUE = "ingest";

/** One validated request from ingest: a batch of span events for one project. */
export interface IngestJob {
  projectId: string;
  events: IngestEvent[];
  /** ms since epoch when ingest accepted it (for end-to-end lag metrics). */
  receivedAt: number;
}

/** Retries with backoff if the span store is briefly down; old jobs are trimmed. */
export const ingestJobOptions = {
  attempts: 8,
  backoff: { type: "exponential", delay: 500 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 10_000 },
} as const;

/**
 * Producer side (ingest). The connection fails fast while Redis is down
 * (no offline queue), so ingest can answer 503 instead of hanging.
 */
export function createIngestQueue(redisUrl: string, opts: Partial<QueueOptions> = {}) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const queue = new Queue<IngestJob>(INGEST_QUEUE, {
    connection,
    defaultJobOptions: ingestJobOptions,
    ...opts,
  });
  return {
    queue,
    connection,
    enqueue: async (job: IngestJob) => {
      await queue.add("batch", job);
    },
    close: async () => {
      await queue.close();
      connection.disconnect();
    },
  };
}

/** Consumer connection (worker): BullMQ needs blocking commands to retry forever. */
export const workerConnection = (redisUrl: string) =>
  new Redis(redisUrl, { maxRetriesPerRequest: null });
