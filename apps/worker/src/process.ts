import type { SpanStore } from "@agentscope/db";
import type { IngestJob } from "@agentscope/queue";
import type { IngestEvent } from "@agentscope/schema";

export interface ProcessResult {
  spans: number;
  /** ms from ingest accepting the batch to spans being stored. */
  lagMs: number;
}

export interface BatcherOptions {
  /** Flush once this many events are buffered. */
  maxEvents?: number;
  /** …or this long after the first buffered job. */
  maxWaitMs?: number;
  now?: () => number;
  /** Called after a successful write (e.g. to schedule issue detection). Must not throw. */
  onWritten?: (projectId: string, events: IngestEvent[]) => void;
}

interface Pending {
  job: IngestJob;
  resolve: (r: ProcessResult) => void;
  reject: (e: unknown) => void;
}

/**
 * Micro-batches jobs into few large writes (one per project per flush). Large
 * inserts are what both Postgres and ClickHouse want; one write per small job
 * capped the worker at ~6k spans/sec. Each job's promise settles when its
 * write does, so BullMQ still retries exactly the jobs that failed.
 */
export function createBatcher(store: Pick<SpanStore, "writeEvents">, opts: BatcherOptions = {}) {
  const maxEvents = opts.maxEvents ?? 5000;
  const maxWaitMs = opts.maxWaitMs ?? 50;
  const now = opts.now ?? Date.now;
  let buffer: Pending[] = [];
  let buffered = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    const items = buffer;
    buffer = [];
    buffered = 0;
    const byProject = new Map<string, Pending[]>();
    for (const p of items) {
      const list = byProject.get(p.job.projectId) ?? [];
      list.push(p);
      byProject.set(p.job.projectId, list);
    }
    await Promise.all(
      [...byProject].map(async ([projectId, list]) => {
        try {
          const written = list.flatMap((p) => p.job.events);
          const spans = await store.writeEvents(projectId, written);
          try {
            opts.onWritten?.(projectId, written);
          } catch {}
          const t = now();
          // Spans written are shared by the jobs in this write; attribute by event share.
          const events = list.reduce((n, p) => n + p.job.events.length, 0) || 1;
          for (const p of list)
            p.resolve({
              spans: Math.round((spans * p.job.events.length) / events),
              lagMs: t - p.job.receivedAt,
            });
        } catch (err) {
          for (const p of list) p.reject(err);
        }
      }),
    );
  }

  return {
    add(job: IngestJob): Promise<ProcessResult> {
      return new Promise((resolve, reject) => {
        buffer.push({ job, resolve, reject });
        buffered += job.events.length;
        if (buffered >= maxEvents) void flush();
        else timer ??= setTimeout(() => void flush(), maxWaitMs);
      });
    },
    flush,
  };
}

/** Unbatched: writes one job directly. Kept for tests and tiny deployments. */
export function createProcessor(store: Pick<SpanStore, "writeEvents">, now = Date.now) {
  return async (job: IngestJob): Promise<ProcessResult> => {
    const spans = await store.writeEvents(job.projectId, job.events);
    return { spans, lagMs: now() - job.receivedAt };
  };
}
