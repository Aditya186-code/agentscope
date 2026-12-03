import type { ExperimentUpload, FeedbackInput, IngestEvent } from "@agentscope/schema";
import { Queue, type QueueOptions } from "bullmq";
import { Redis } from "ioredis";

export const INGEST_QUEUE = "ingest";
export const REPLAY_QUEUE = "replay";
export const EXPERIMENT_QUEUE = "experiments";
export const EXPLAIN_QUEUE = "explain";
export const FEEDBACK_QUEUE = "feedback";

/** End-user feedback from `POST /v1/feedback`; the worker upserts it. */
export interface FeedbackJob {
  projectId: string;
  feedback: FeedbackInput;
  receivedAt: number;
}

/** An uploaded experiment; the worker computes its summary and saves it. */
export interface ExperimentJob {
  projectId: string;
  upload: ExperimentUpload;
}

/** "Replay from this step": run by the worker, written as a new trace. */
export interface ReplayJob {
  projectId: string;
  /** Original trace and the LLM span to replay from. */
  traceId: string;
  spanId: string;
  edits: { system?: string; model?: string; maxTokens?: number };
  /** Pre-assigned so the UI can open the replay right away. */
  replayTraceId: string;
}

/** Producer for replay jobs (web). One attempt: a replay costs money; the user retries. */
export function createReplayQueue(redisUrl: string) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const queue = new Queue<ReplayJob>(REPLAY_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 500 },
    },
  });
  return {
    queue,
    enqueue: async (job: ReplayJob) => {
      await queue.add("replay", job, { jobId: job.replayTraceId });
    },
    close: async () => {
      await queue.close();
      connection.disconnect();
    },
  };
}

/** "Why did this fail?": the worker asks Claude (project key) and stores the answer. */
export interface ExplainJob {
  projectId: string;
  traceId: string;
  /** Matches trace_explanations.request_id; a newer request makes this one's result stale. */
  requestId: string;
}

/** Producer for explain jobs (web). One attempt; jobs for the same trace are deduplicated. */
export function createExplainQueue(redisUrl: string) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const queue = new Queue<ExplainJob>(EXPLAIN_QUEUE, {
    connection,
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: { count: 200 } },
  });
  return {
    queue,
    enqueue: async (job: ExplainJob) => {
      await queue.add("explain", job, { jobId: `explain-${job.requestId}` });
    },
  };
}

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
  const experimentQueue = new Queue<ExperimentJob>(EXPERIMENT_QUEUE, {
    connection,
    defaultJobOptions: ingestJobOptions,
  });
  const feedbackQueue = new Queue<FeedbackJob>(FEEDBACK_QUEUE, {
    connection,
    defaultJobOptions: ingestJobOptions,
  });
  return {
    queue,
    connection,
    enqueueFeedback: async (job: FeedbackJob) => {
      await feedbackQueue.add("feedback", job);
    },
    enqueue: async (job: IngestJob) => {
      await queue.add("batch", job);
    },
    /** jobId = experiment id, so a retried upload isn't queued twice. */
    enqueueExperiment: async (job: ExperimentJob) => {
      await experimentQueue.add("experiment", job, { jobId: job.upload.id });
    },
    close: async () => {
      await experimentQueue.close();
      await feedbackQueue.close();
      await queue.close();
      connection.disconnect();
    },
  };
}

/** Consumer connection (worker): BullMQ needs blocking commands to retry forever. */
export const workerConnection = (redisUrl: string) =>
  new Redis(redisUrl, { maxRetriesPerRequest: null });
