import { describe, expect, it } from "vitest";
import { createBatcher, createProcessor } from "./process.ts";

describe("ingest processor", () => {
  it("writes the batch for the job's project and reports lag", async () => {
    const calls: unknown[] = [];
    const run = createProcessor(
      {
        writeEvents: async (projectId, events) => {
          calls.push([projectId, events.length]);
          return events.length;
        },
      },
      () => 1500,
    );
    const r = await run({ projectId: "p1", events: [{} as never, {} as never], receivedAt: 1000 });
    expect(calls).toEqual([["p1", 2]]);
    expect(r).toEqual({ spans: 2, lagMs: 500 });
  });

  it("rethrows store errors so BullMQ retries", async () => {
    const run = createProcessor({ writeEvents: () => Promise.reject(new Error("db down")) });
    await expect(run({ projectId: "p", events: [], receivedAt: 0 })).rejects.toThrow("db down");
  });
});

describe("batcher", () => {
  const ev = (n: number) => Array.from({ length: n }, () => ({}) as never);
  const fakeStore = (fail?: string) => {
    const writes: Array<[string, number]> = [];
    return {
      writes,
      store: {
        writeEvents: async (projectId: string, events: unknown[]) => {
          if (projectId === fail) throw new Error("boom");
          writes.push([projectId, events.length]);
          return events.length;
        },
      },
    };
  };

  it("merges many jobs into one write per project", async () => {
    const { store, writes } = fakeStore();
    const b = createBatcher(store, { maxEvents: 1000, maxWaitMs: 5 });
    const results = await Promise.all([
      b.add({ projectId: "a", events: ev(10), receivedAt: 0 }),
      b.add({ projectId: "a", events: ev(20), receivedAt: 0 }),
      b.add({ projectId: "b", events: ev(5), receivedAt: 0 }),
    ]);
    expect(writes.sort()).toEqual([
      ["a", 30],
      ["b", 5],
    ]);
    expect(results.map((r) => r.spans)).toEqual([10, 20, 5]);
  });

  it("flushes immediately when the buffer is full", async () => {
    const { store, writes } = fakeStore();
    const b = createBatcher(store, { maxEvents: 10, maxWaitMs: 60_000 });
    await b.add({ projectId: "a", events: ev(12), receivedAt: 0 });
    expect(writes).toEqual([["a", 12]]);
  });

  it("fails only the jobs whose project write failed", async () => {
    const { store } = fakeStore("bad");
    const b = createBatcher(store, { maxWaitMs: 1 });
    const [ok, bad] = await Promise.allSettled([
      b.add({ projectId: "good", events: ev(1), receivedAt: 0 }),
      b.add({ projectId: "bad", events: ev(1), receivedAt: 0 }),
    ]);
    expect(ok.status).toBe("fulfilled");
    expect(bad.status).toBe("rejected");
  });
});
