import type { IngestEvent } from "@agentscope/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { makeStores } from "../test/stores.ts";
import { createDb } from "./client.ts";
import { organizations, projects } from "./schema.ts";
import type { SpanStore, TraceFilters } from "./span-store.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
const { stores, close } = makeStores(db);
let pid: string;
afterAll(async () => {
  await close();
  await client.end();
});

const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const MIN = 60_000;

/** One trace: root + one llm child. */
function trace(o: {
  id: string;
  name: string;
  question: string;
  agoMs: number;
  durMs: number;
  model: string;
  tokens: number;
  error?: boolean;
  tags?: string[];
  user?: string;
}): IngestEvent[] {
  const root = `${o.id}-root`;
  return [
    {
      type: "span-start",
      span: {
        id: root,
        traceId: o.id,
        parentId: null,
        name: o.name,
        type: "agent",
        startTime: iso(o.agoMs),
        input: { question: o.question },
        tags: o.tags ?? [],
        attributes: {},
        userId: o.user,
      },
    },
    {
      type: "span-start",
      span: {
        id: `${o.id}-llm`,
        traceId: o.id,
        parentId: root,
        name: "llm",
        type: "llm",
        startTime: iso(o.agoMs - 1),
        model: o.model,
        tags: [],
        attributes: {},
      },
    },
    {
      type: "span-end",
      span: {
        id: `${o.id}-llm`,
        traceId: o.id,
        model: o.model,
        endTime: iso(o.agoMs - 2),
        status: o.error ? "error" : "ok",
        usage: {
          promptTokens: o.tokens,
          completionTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      },
    },
    {
      type: "span-end",
      span: { id: root, traceId: o.id, endTime: iso(o.agoMs - o.durMs), status: "ok" },
    },
  ];
}

describe.each(stores)("%s span store", (_kind, store: SpanStore) => {
  beforeAll(async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "f", slug: `f-${crypto.randomUUID()}` })
      .returning();
    if (!org) throw new Error("org");
    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, name: "f", slug: "f" })
      .returning();
    if (!project) throw new Error("project");
    pid = project.id;
    await store.writeEvents(pid, [
      // Opus 5.5: $4/M input → 10k tokens = $0.04, 20k = $0.08
      ...trace({
        id: "a",
        name: "support-agent",
        question: "Refund order 4471",
        agoMs: 5 * MIN,
        durMs: 3000,
        model: "claude-opus-5-5",
        tokens: 20_000,
        error: true,
        tags: ["prod"],
        user: "u1",
      }),
      ...trace({
        id: "b",
        name: "support-agent",
        question: "Where is order 6033?",
        agoMs: 30 * MIN,
        durMs: 800,
        model: "claude-sonnet-5-5",
        tokens: 1000,
        tags: ["prod", "beta"],
        user: "u2",
      }),
      ...trace({
        id: "c",
        name: "research-agent",
        question: "Compare 100% cotton_shirts",
        agoMs: 3 * 60 * MIN,
        durMs: 12_000,
        model: "claude-opus-5-5",
        tokens: 10_000,
        tags: ["staging"],
        user: "u1",
      }),
    ]);
  });

  const ids = async (filters: TraceFilters) =>
    (await store.listTraces(pid, { filters })).traces.map((t) => t.traceId);

  describe("listTraces filters", () => {
    it("no filters → all, newest first", async () =>
      expect(await ids({})).toEqual(["a", "b", "c"]));
    it("status", async () => {
      expect(await ids({ status: "error" })).toEqual(["a"]);
      expect(await ids({ status: "ok" })).toEqual(["b", "c"]);
    });
    it("search matches name or input, case-insensitive", async () => {
      expect(await ids({ q: "REFUND" })).toEqual(["a"]);
      expect(await ids({ q: "research" })).toEqual(["c"]);
    });
    it("search treats % and _ literally", async () => {
      expect(await ids({ q: "100%" })).toEqual(["c"]);
      expect(await ids({ q: "%" })).toEqual(["c"]);
      expect(await ids({ q: "n_shirts" })).toEqual(["c"]); // literal underscore
      expect(await ids({ q: "t_n" })).toEqual([]); // would match "ton" if _ were a wildcard
    });
    it("name, model, tag, user", async () => {
      expect(await ids({ name: "support-agent" })).toEqual(["a", "b"]);
      expect(await ids({ model: "claude-sonnet-5-5" })).toEqual(["b"]);
      expect(await ids({ tag: "prod" })).toEqual(["a", "b"]);
      expect(await ids({ userId: "u1" })).toEqual(["a", "c"]);
    });
    it("time range, min cost, min duration", async () => {
      expect(await ids({ since: new Date(now - 60 * MIN) })).toEqual(["a", "b"]);
      expect(await ids({ minCostUsd: 0.05 })).toEqual(["a"]);
      expect(await ids({ minDurationMs: 2000 })).toEqual(["a", "c"]);
    });
    it("combines filters with AND", async () => {
      expect(
        await ids({ status: "error", since: new Date(now - 60 * MIN), minCostUsd: 0.05 }),
      ).toEqual(["a"]);
      expect(await ids({ tag: "prod", model: "claude-opus-5-5", status: "ok" })).toEqual([]);
    });
    it("paginates within a filter", async () => {
      const p1 = await store.listTraces(pid, { limit: 1, filters: { userId: "u1" } });
      expect(p1.traces.map((t) => t.traceId)).toEqual(["a"]);
      const p2 = await store.listTraces(pid, {
        limit: 1,
        cursor: p1.nextCursor,
        filters: { userId: "u1" },
      });
      expect(p2.traces.map((t) => t.traceId)).toEqual(["c"]);
      expect(p2.nextCursor).toBeNull();
    });
  });

  describe("getOverview", () => {
    it("totals and buckets over a time range", async () => {
      const o = await store.getOverview(pid, {
        since: new Date(now - 24 * 60 * MIN),
        bucketSeconds: 3600,
        until: new Date(now),
      });
      expect(o.totals.traces).toBe(3);
      expect(o.totals.errors).toBe(1);
      expect(o.totals.tokens).toBe(31_000);
      expect(o.totals.costUsd).toBeCloseTo(0.04 + 0.08 + 0.002, 6);
      expect(o.totals.p50Ms).toBeGreaterThanOrEqual(2000);
      expect(o.totals.p95Ms).toBeGreaterThanOrEqual(10_000);
      expect(o.buckets.length).toBeGreaterThanOrEqual(24);
      expect(o.buckets.reduce((n, b) => n + b.traces, 0)).toBe(3);
    });

    it("is empty for a range with no traces", async () => {
      const o = await store.getOverview(pid, {
        since: new Date(now + 60 * MIN),
        bucketSeconds: 60,
        until: new Date(now + 70 * MIN),
      });
      expect(o.totals.traces).toBe(0);
      expect(o.totals.p50Ms).toBeNull();
    });
  });

  describe("getTraceFacets", () => {
    it("returns distinct names, models and tags", async () => {
      expect(await store.getTraceFacets(pid)).toEqual({
        names: ["research-agent", "support-agent"],
        models: ["claude-opus-5-5", "claude-sonnet-5-5"],
        tags: ["beta", "prod", "staging"],
      });
    });
  });
});
