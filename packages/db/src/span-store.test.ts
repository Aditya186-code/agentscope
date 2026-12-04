import type { IngestEvent } from "@agentscope/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_CLICKHOUSE_URL, TEST_DATABASE_URL } from "../test/env.ts";
import { makeStores } from "../test/stores.ts";
import { createClickHouse } from "./clickhouse/client.ts";
import { ClickHouseSpanStore, purgeDeletedProjects } from "./clickhouse/store.ts";
import { createDb } from "./client.ts";
import { organizations, projects } from "./schema.ts";
import { parseSearch } from "./span-store.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
const { stores, close } = makeStores(db);
let projectId: string;

beforeAll(async () => {
  // Fresh org/project per run so tests are isolated without truncating tables.
  const slug = `test-${crypto.randomUUID()}`;
  const [org] = await db.insert(organizations).values({ name: "t", slug }).returning();
  if (!org) throw new Error("org insert failed");
  const [project] = await db
    .insert(projects)
    .values({ orgId: org.id, name: "t", slug: "p" })
    .returning();
  if (!project) throw new Error("project insert failed");
  projectId = project.id;
});

afterAll(async () => {
  await close();
  await client.end();
});

const t = (s: number) => `2026-12-02T10:00:0${s}.000Z`;

describe.each(stores)("%s span store", (_kind, store) => {
  describe("writes", () => {
    it("writes a nested trace and reads it back in start order", async () => {
      const events: IngestEvent[] = [
        {
          type: "span-start",
          span: {
            id: "root",
            traceId: "tr1",
            parentId: null,
            name: "agent",
            type: "agent",
            startTime: t(0),
            input: { q: "hi" },
            tags: ["prod"],
            attributes: {},
          },
        },
        {
          type: "span-start",
          span: {
            id: "llm1",
            traceId: "tr1",
            parentId: "root",
            name: "plan",
            type: "llm",
            startTime: t(1),
            model: "claude-sonnet-5-5",
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-end",
          span: {
            id: "llm1",
            traceId: "tr1",
            endTime: t(2),
            status: "ok",
            usage: {
              promptTokens: 100,
              completionTokens: 20,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        },
        {
          type: "span-end",
          span: { id: "root", traceId: "tr1", endTime: t(3), status: "ok", output: "bye" },
        },
      ];
      expect(await store.writeEvents(projectId, events)).toBe(2);

      const trace = await store.getTrace(projectId, "tr1");
      expect(trace.map((s) => s.id)).toEqual(["root", "llm1"]);
      expect(trace[0]).toMatchObject({
        input: { q: "hi" },
        output: "bye",
        tags: ["prod"],
        status: "ok",
      });
      expect(trace[1]).toMatchObject({
        parentId: "root",
        model: "claude-sonnet-5-5",
        promptTokens: 100,
      });
    });

    it("merges an end event that arrives in a later batch (and before its start)", async () => {
      await store.writeEvents(projectId, [
        {
          type: "span-end",
          span: {
            id: "late",
            traceId: "tr2",
            endTime: t(5),
            status: "error",
            errorMessage: "boom",
          },
        },
      ]);
      await store.writeEvents(projectId, [
        {
          type: "span-start",
          span: {
            id: "late",
            traceId: "tr2",
            parentId: null,
            name: "tool",
            type: "tool",
            startTime: t(4),
            tags: [],
            attributes: {},
          },
        },
      ]);
      const [span] = await store.getTrace(projectId, "tr2");
      expect(span).toMatchObject({ name: "tool", status: "error", errorMessage: "boom" });
    });

    it("is idempotent when the same batch is retried", async () => {
      const batch: IngestEvent[] = [
        {
          type: "span-start",
          span: {
            id: "dup",
            traceId: "tr3",
            parentId: null,
            name: "x",
            type: "custom",
            startTime: t(0),
            tags: [],
            attributes: {},
          },
        },
      ];
      await store.writeEvents(projectId, batch);
      await store.writeEvents(projectId, batch);
      expect(await store.getTrace(projectId, "tr3")).toHaveLength(1);
    });

    it("writes batches larger than one statement allows (chunked)", async () => {
      const big: IngestEvent[] = Array.from({ length: 2500 }, (_, i) => ({
        type: "span-start",
        span: {
          id: `big-${i}`,
          traceId: "tr-big",
          parentId: i ? "big-0" : null,
          name: "s",
          type: "custom",
          startTime: t(0),
          tags: [],
          attributes: {},
        },
      }));
      expect(await store.writeEvents(projectId, big)).toBe(2500);
      expect(await store.getTraceSpans(projectId, "tr-big")).toHaveLength(2500);
    });

    it("keeps projects isolated", async () => {
      expect(await store.getTrace(crypto.randomUUID(), "tr1")).toEqual([]);
    });
  });

  describe("trace queries", () => {
    let pid: string;
    beforeAll(async () => {
      const [org] = await db
        .insert(organizations)
        .values({ name: "q", slug: `q-${crypto.randomUUID()}` })
        .returning();
      if (!org) throw new Error("org");
      const [project] = await db
        .insert(projects)
        .values({ orgId: org.id, name: "q", slug: "q" })
        .returning();
      if (!project) throw new Error("project");
      pid = project.id;
      const ev = (trace: string, sec: number, err = false): IngestEvent[] => [
        {
          type: "span-start",
          span: {
            id: `${trace}-root`,
            traceId: trace,
            parentId: null,
            name: "agent",
            type: "agent",
            startTime: `2026-12-02T10:00:${String(sec).padStart(2, "0")}.000Z`,
            input: { q: trace },
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-start",
          span: {
            id: `${trace}-llm`,
            traceId: trace,
            parentId: `${trace}-root`,
            name: "llm",
            type: "llm",
            startTime: `2026-12-02T10:00:${String(sec).padStart(2, "0")}.100Z`,
            model: "claude-opus-5-5",
            input: { big: "payload" },
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-end",
          span: {
            id: `${trace}-llm`,
            traceId: trace,
            model: "claude-opus-5-5",
            endTime: `2026-12-02T10:00:${String(sec).padStart(2, "0")}.500Z`,
            status: err ? "error" : "ok",
            usage: {
              promptTokens: 1000,
              completionTokens: 100,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        },
        {
          type: "span-end",
          span: {
            id: `${trace}-root`,
            traceId: trace,
            endTime: `2026-12-02T10:00:${String(sec + 1).padStart(2, "0")}.000Z`,
            status: "ok",
          },
        },
      ];
      await store.writeEvents(pid, [...ev("t1", 10), ...ev("t2", 20, true), ...ev("t3", 30)]);
    });

    it("lists traces newest first with totals, and paginates", async () => {
      const first = await store.listTraces(pid, { limit: 2 });
      expect(first.traces.map((t) => t.traceId)).toEqual(["t3", "t2"]);
      expect(first.traces[0]).toMatchObject({
        spanCount: 2,
        errorCount: 0,
        totalTokens: 1100,
        durationMs: 1000,
        status: "ok",
      });
      expect(first.traces[0]?.costUsd).toBeCloseTo(0.006);
      expect(first.traces[1]?.status).toBe("error"); // child error bubbles up
      expect(first.traces[1]?.errorCount).toBe(1);
      const second = await store.listTraces(pid, { limit: 2, cursor: first.nextCursor });
      expect(second.traces.map((t) => t.traceId)).toEqual(["t1"]);
      expect(second.nextCursor).toBeNull();
      const picked = await store.listTraces(pid, { filters: { traceIds: ["t1", "t3"] } });
      expect(picked.traces.map((t) => t.traceId)).toEqual(["t3", "t1"]);
      expect((await store.listTraces(pid, { filters: { traceIds: [] } })).traces).toEqual([]);
    });

    it("returns the span tree without payloads, and one span with payloads", async () => {
      const tree = await store.getTraceSpans(pid, "t1");
      expect(tree.map((s) => s.id)).toEqual(["t1-root", "t1-llm"]);
      expect(tree[0]).not.toHaveProperty("input");
      const span = await store.getSpan(pid, "t1", "t1-llm");
      expect(span?.input).toEqual({ big: "payload" });
      expect(await store.getSpan(pid, "t1", "nope")).toBeNull();
    });

    it("loads several spans with payloads in one call, matching trace + span pairs", async () => {
      const got = await store.getSpans(pid, [
        { traceId: "t1", spanId: "t1-llm" },
        { traceId: "t1", spanId: "t1-root" },
        { traceId: "t2", spanId: "t1-llm" }, // wrong trace for this span → skipped
        { traceId: "t1", spanId: "nope" },
      ]);
      const byId = Object.fromEntries(got.map((s) => [s.id, s]));
      expect(Object.keys(byId).sort()).toEqual(["t1-llm", "t1-root"]);
      expect(byId["t1-llm"]).toMatchObject({ traceId: "t1", input: { big: "payload" } });
      expect(await store.getSpans(pid, [])).toEqual([]);
      expect(
        await store.getSpans(crypto.randomUUID(), [{ traceId: "t1", spanId: "t1-llm" }]),
      ).toEqual([]);
    });
  });
});

describe.each(stores)("%s deleteTraces", (_kind, store) => {
  const root = (trace: string, start: string, userId?: string): IngestEvent[] => [
    {
      type: "span-start",
      span: {
        id: `${trace}-r`,
        traceId: trace,
        parentId: null,
        name: "agent",
        type: "agent",
        startTime: start,
        userId,
        tags: [],
        attributes: {},
      },
    },
    {
      type: "span-start",
      span: {
        id: `${trace}-c`,
        traceId: trace,
        parentId: `${trace}-r`,
        name: "tool",
        type: "tool",
        startTime: start,
        tags: [],
        attributes: {},
      },
    },
  ];

  it("deletes whole traces by age or by user, in batches, only in this project", async () => {
    const newProject = async () => {
      const [org] = await db
        .insert(organizations)
        .values({ name: "d", slug: `d-${crypto.randomUUID()}` })
        .returning();
      const [p] = await db
        .insert(projects)
        .values({ orgId: org?.id as string, name: "d", slug: "d" })
        .returning();
      return p?.id as string;
    };
    const pid = await newProject();
    const other = await newProject();
    await store.writeEvents(pid, [
      ...root("old1", "2026-01-01T00:00:00.000Z"),
      ...root("old2", "2026-01-02T00:00:00.000Z"),
      ...root("new1", "2026-12-01T00:00:00.000Z", "alice"),
      ...root("new2", "2026-12-01T00:00:00.000Z", "bob"),
    ]);
    await store.writeEvents(other, root("old1", "2026-01-01T00:00:00.000Z", "alice"));

    const before = new Date("2026-06-01T00:00:00.000Z");
    const first = await store.deleteTraces(pid, { before }, 1);
    expect(first).toHaveLength(1);
    const second = await store.deleteTraces(pid, { before }, 10);
    expect([...first, ...second].sort()).toEqual(["old1", "old2"]);
    expect(await store.deleteTraces(pid, { before }, 10)).toEqual([]);

    expect(await store.deleteTraces(pid, { userId: "alice" })).toEqual(["new1"]);
    expect(await store.getTraceSpans(pid, "new1")).toEqual([]);
    expect(await store.getTraceSpans(pid, "old1")).toEqual([]);
    expect(await store.getTraceSpans(pid, "new2")).toHaveLength(2);
    expect((await store.listTraces(pid)).traces.map((t) => t.traceId)).toEqual(["new2"]);
    expect(await store.getTraceSpans(other, "old1")).toHaveLength(2); // other project untouched
  });
});

describe("purgeDeletedProjects (clickhouse)", () => {
  it("removes rows of projects missing from Postgres, keeps the rest", async () => {
    const ch = createClickHouse(TEST_CLICKHOUSE_URL);
    const chStore = new ClickHouseSpanStore(ch);
    const gone = `gone-${crypto.randomUUID()}`;
    const ev = (id: string): IngestEvent[] => [
      {
        type: "span-start",
        span: {
          id,
          traceId: id,
          parentId: null,
          name: "x",
          type: "custom",
          startTime: t(0),
          tags: [],
          attributes: {},
        },
      },
    ];
    await chStore.writeEvents(gone, ev("g1"));
    await chStore.writeEvents(projectId, ev("kept1"));
    // Everything except `gone` counts as existing (other test files share this database).
    const others = await (
      await ch.query({ query: "SELECT DISTINCT project_id FROM traces", format: "JSONEachRow" })
    ).json<{ project_id: string }>();
    const purged = await purgeDeletedProjects(ch, async () =>
      others.map((r) => r.project_id).filter((p) => p !== gone),
    );
    expect(purged).toEqual([gone]);
    expect(await chStore.getTraceSpans(gone, "g1")).toHaveLength(0);
    expect(await chStore.getTraceSpans(projectId, "kept1")).toHaveLength(1);
    await ch.close();
  });
});

describe.each(stores)("%s full-text search", (_kind, store) => {
  it("q matches any span's input, output or error, case-insensitively", async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "s", slug: `s-${crypto.randomUUID()}` })
      .returning();
    const [p] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "s", slug: "s" })
      .returning();
    const pid = p?.id as string;
    const run = (trace: string, tool: { input: unknown; output?: unknown; error?: string }) =>
      store.writeEvents(pid, [
        {
          type: "span-start",
          span: {
            id: `${trace}-r`,
            traceId: trace,
            parentId: null,
            name: "support-agent",
            type: "agent",
            startTime: "2026-12-02T10:00:00.000Z",
            input: { question: "hello" },
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-start",
          span: {
            id: `${trace}-t`,
            traceId: trace,
            parentId: `${trace}-r`,
            name: "lookup_order",
            type: "tool",
            startTime: "2026-12-02T10:00:00.100Z",
            input: tool.input,
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-end",
          span: {
            id: `${trace}-t`,
            traceId: trace,
            endTime: "2026-12-02T10:00:00.200Z",
            output: tool.output,
            status: tool.error ? "error" : "ok",
            errorMessage: tool.error,
          },
        },
      ]);
    await run("in-input", { input: { order: "A-7781" } });
    await run("in-output", { input: {}, output: { carrier: "FedEx Ground" } });
    await run("in-error", { input: {}, error: "Warehouse TIMEOUT after 30s" });
    const find = async (q: string) =>
      (await store.listTraces(pid, { filters: { q } })).traces.map((t) => t.traceId).sort();
    expect(await find("a-7781")).toEqual(["in-input"]);
    expect(await find("fedex ground")).toEqual(["in-output"]);
    expect(await find("warehouse timeout")).toEqual(["in-error"]);
    expect(await find("SUPPORT-agent")).toEqual(["in-error", "in-input", "in-output"]);
    expect(await find("50%_off")).toEqual([]);
    expect(await find("output: fedex")).toEqual(["in-output"]);
    expect(await find("input:fedex")).toEqual([]);
    expect(await find('INPUT:"a-7781"')).toEqual(["in-input"]);
    expect(await find("input:support-agent")).toEqual([]); // the name isn't an input
    // with a time range too (ClickHouse also prunes spans by insert time)
    const since = new Date("2026-12-01T00:00:00.000Z");
    expect((await store.listTraces(pid, { filters: { q: "fedex", since } })).traces).toHaveLength(
      1,
    );
  });
});

describe("parseSearch", () => {
  it("reads input:/output: prefixes and quotes", () => {
    expect(parseSearch("  refund ")).toEqual({ text: "refund", field: "all" });
    expect(parseSearch('output: "not found"')).toEqual({ text: "not found", field: "output" });
    expect(parseSearch("Input:x")).toEqual({ text: "x", field: "input" });
    expect(parseSearch("input:")).toEqual({ text: "", field: "input" });
    expect(parseSearch('"')).toEqual({ text: '"', field: "all" });
  });
});

describe.each(stores)("%s environment (production vs eval runs)", (_kind, store) => {
  it("env=prod hides eval-tagged runs, env=eval shows only them", async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "e", slug: `e-${crypto.randomUUID()}` })
      .returning();
    const [p] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "e", slug: "e" })
      .returning();
    const pid = p?.id as string;
    const run = (trace: string, tags: string[]) =>
      store.writeEvents(pid, [
        {
          type: "span-start",
          span: {
            id: `${trace}-r`,
            traceId: trace,
            parentId: null,
            name: "agent",
            type: "agent",
            startTime: "2026-12-02T10:00:00.000Z",
            sessionId: `sess-${trace}`,
            tags,
            attributes: {},
          },
        },
        {
          type: "span-start",
          span: {
            id: `${trace}-c`,
            traceId: trace,
            parentId: `${trace}-r`,
            name: "llm",
            type: "llm",
            startTime: "2026-12-02T10:00:00.100Z",
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-end",
          span: {
            id: `${trace}-r`,
            traceId: trace,
            endTime: "2026-12-02T10:00:01.000Z",
            status: "ok",
          },
        },
      ]);
    await run("prod-1", ["live"]);
    await run("prod-2", []);
    await run("eval-1", ["eval", "mock"]);

    const ids = async (env?: "prod" | "eval") =>
      (await store.listTraces(pid, { filters: { env } })).traces.map((t) => t.traceId).sort();
    expect(await ids()).toEqual(["eval-1", "prod-1", "prod-2"]);
    expect(await ids("prod")).toEqual(["prod-1", "prod-2"]);
    expect(await ids("eval")).toEqual(["eval-1"]);

    const since = new Date("2026-12-01T00:00:00.000Z");
    const count = async (env?: "prod" | "eval") =>
      (await store.getOverview(pid, { since, bucketSeconds: 3600, env })).totals.traces;
    expect([await count(), await count("prod"), await count("eval")]).toEqual([3, 2, 1]);

    const sessions = async (env?: "prod" | "eval") =>
      (await store.listSessions(pid, { since, env })).map((s) => s.sessionId).sort();
    expect(await sessions("prod")).toEqual(["sess-prod-1", "sess-prod-2"]);
    expect(await sessions("eval")).toEqual(["sess-eval-1"]);
  });
});

describe.each(stores)("%s home breakdowns", (_kind, store) => {
  it("breaks runs down by agent and model, lists costly runs, respects until + env", async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "b", slug: `b-${crypto.randomUUID()}` })
      .returning();
    const [p] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "b", slug: "b" })
      .returning();
    const pid = p?.id as string;
    const run = (
      trace: string,
      agent: string,
      model: string,
      cost: number,
      fail: boolean,
      at: string,
      tags: string[] = [],
    ) =>
      store.writeEvents(pid, [
        {
          type: "span-start",
          span: {
            id: `${trace}-r`,
            traceId: trace,
            parentId: null,
            name: agent,
            type: "agent",
            startTime: at,
            tags,
            attributes: {},
          },
        },
        {
          type: "span-start",
          span: {
            id: `${trace}-l`,
            traceId: trace,
            parentId: `${trace}-r`,
            name: "llm",
            type: "llm",
            startTime: at,
            model,
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-end",
          span: {
            id: `${trace}-l`,
            traceId: trace,
            endTime: at.replace(":00.000Z", ":01.000Z"),
            status: fail ? "error" : "ok",
            model,
            usage: {
              promptTokens: Math.round(cost * 1e6),
              completionTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        },
        {
          type: "span-end",
          span: {
            id: `${trace}-r`,
            traceId: trace,
            endTime: at.replace(":00.000Z", ":02.000Z"),
            status: "ok",
          },
        },
      ]);
    await run("b1", "support", "claude-opus-5-5", 1, true, "2026-12-02T10:00:00.000Z");
    await run("b2", "support", "claude-opus-5-5", 1, false, "2026-12-02T10:01:00.000Z");
    await run("b3", "billing", "claude-haiku-5-5", 1, false, "2026-12-02T10:02:00.000Z");
    await run("b4", "support", "claude-opus-5-5", 1, true, "2026-12-02T12:00:00.000Z"); // after `until`
    await run("b5", "evals", "claude-haiku-5-5", 1, true, "2026-12-02T10:03:00.000Z", ["eval"]);

    const range = {
      since: new Date("2026-12-02T09:00:00.000Z"),
      until: new Date("2026-12-02T11:00:00.000Z"),
      env: "prod" as const,
    };
    const agents = await store.getBreakdown(pid, { ...range, by: "agent" });
    expect(agents.map((a) => [a.key, a.count, a.errors])).toEqual([
      ["support", 2, 1],
      ["billing", 1, 0],
    ]);
    expect(agents[0]?.p95Ms).toBeGreaterThan(1000);
    const models = await store.getBreakdown(pid, { ...range, by: "model" });
    expect(models.map((m) => [m.key, m.count, m.errors]).sort()).toEqual([
      ["claude-haiku-5-5", 1, 0],
      ["claude-opus-5-5", 2, 1],
    ]);
    expect(models[0]?.key).toBe("claude-opus-5-5"); // costliest first
    const costly = await store.topTracesByCost(pid, { ...range, limit: 10 });
    expect(costly.map((t) => t.traceId).sort()).toEqual(["b1", "b2", "b3"]);
    expect(costly.find((t) => t.traceId === "b1")?.hasError).toBe(true);

    const traces = await store.listTraces(pid, {
      filters: { since: range.since, until: range.until },
    });
    expect(traces.traces.map((t) => t.traceId).sort()).toEqual(["b1", "b2", "b3", "b5"]);
    const ov = await store.getOverview(pid, { ...range, bucketSeconds: 3600 });
    expect(ov.totals.traces).toBe(3);
  });
});
