import type { IngestEvent } from "@agentscope/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import {
  applyRetention,
  projectRetentionDays,
  purgeTraces,
  setProjectRetention,
} from "./retention.ts";
import { enqueueReviews, reviewCounts } from "./reviews.ts";
import { organizations, projects, traceExplanations } from "./schema.ts";
import { PostgresSpanStore } from "./span-store.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
const store = new PostgresSpanStore(db);
afterAll(() => client.end());

async function newProject() {
  const [org] = await db
    .insert(organizations)
    .values({ name: "r", slug: `r-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "r", slug: "r" })
    .returning();
  return p?.id as string;
}

const run = (trace: string, start: Date, userId?: string): IngestEvent => ({
  type: "span-start",
  span: {
    id: `${trace}-r`,
    traceId: trace,
    parentId: null,
    name: "agent",
    type: "agent",
    startTime: start.toISOString(),
    userId,
    tags: [],
    attributes: {},
  },
});

describe("retention", () => {
  it("validates and stores the setting", async () => {
    const pid = await newProject();
    expect(await projectRetentionDays(db, pid)).toBeNull();
    await setProjectRetention(db, pid, 30);
    expect(await projectRetentionDays(db, pid)).toBe(30);
    await setProjectRetention(db, pid, null);
    expect(await projectRetentionDays(db, pid)).toBeNull();
    await expect(setProjectRetention(db, pid, 0)).rejects.toThrow();
    await expect(setProjectRetention(db, pid, 1.5)).rejects.toThrow();
  });

  it("applyRetention deletes old traces only where retention is set", async () => {
    const now = new Date("2026-12-03T12:00:00.000Z");
    const day = 86_400_000;
    const kept = await newProject();
    const swept = await newProject();
    await setProjectRetention(db, swept, 7);
    for (const pid of [kept, swept])
      await store.writeEvents(pid, [
        run("old", new Date(now.getTime() - 8 * day)),
        run("recent", new Date(now.getTime() - 6 * day)),
      ]);
    const result = await applyRetention(db, store, now);
    expect(result.find((r) => r.projectId === swept)).toEqual({ projectId: swept, deleted: 1 });
    expect(result.find((r) => r.projectId === kept)).toBeUndefined();
    expect(await store.getTraceSpans(swept, "old")).toEqual([]);
    expect(await store.getTraceSpans(swept, "recent")).toHaveLength(1);
    expect(await store.getTraceSpans(kept, "old")).toHaveLength(1);
  });

  it("purgeTraces by user removes the traces and what was derived from them, in batches", async () => {
    const pid = await newProject();
    const t = new Date("2026-12-01T00:00:00.000Z");
    await store.writeEvents(pid, [
      run("a1", t, "alice"),
      run("a2", t, "alice"),
      run("a3", t, "alice"),
      run("b1", t, "bob"),
    ]);
    await enqueueReviews(db, pid, [
      { traceId: "a1", reason: "manual" },
      { traceId: "b1", reason: "manual" },
    ]);
    await db.insert(traceExplanations).values([
      { projectId: pid, traceId: "a2", status: "done", requestId: "x" },
      { projectId: pid, traceId: "b1", status: "done", requestId: "y" },
    ]);

    expect(await purgeTraces(db, store, pid, { userId: "alice" }, 2)).toBe(3);
    expect((await store.listTraces(pid)).traces.map((r) => r.traceId)).toEqual(["b1"]);
    expect((await reviewCounts(db, pid)).pending).toBe(1);
    const explained = await db
      .select({ traceId: traceExplanations.traceId })
      .from(traceExplanations)
      .where(eq(traceExplanations.projectId, pid));
    expect(explained.map((r) => r.traceId)).toEqual(["b1"]);
    expect(await purgeTraces(db, store, pid, { userId: "nobody" })).toBe(0);
  });
});
