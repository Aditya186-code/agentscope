import type { IngestEvent } from "@agentscope/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { makeStores } from "../test/stores.ts";
import { createDb } from "./client.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
const { stores, close } = makeStores(db);
afterAll(async () => {
  await close();
  await client.end();
});

const base = Date.now() - 60 * 60_000;
const at = (min: number) => new Date(base + min * 60_000).toISOString();

/** A one-turn trace: root agent + one priced llm call. */
function turn(id: string, session: string | undefined, min: number, fail = false): IngestEvent[] {
  return [
    {
      type: "span-start",
      span: {
        id: `${id}-r`,
        traceId: id,
        parentId: null,
        name: "chat",
        type: "agent",
        startTime: at(min),
        input: { message: `turn ${id}` },
        sessionId: session,
        userId: "u1",
        tags: [],
        attributes: {},
      },
    },
    {
      type: "span-end",
      span: { id: `${id}-r`, traceId: id, endTime: at(min + 1), status: fail ? "error" : "ok" },
    },
    {
      type: "span-start",
      span: {
        id: `${id}-l`,
        traceId: id,
        parentId: `${id}-r`,
        name: "llm",
        type: "llm",
        startTime: at(min),
        tags: [],
        attributes: {},
      },
    },
    {
      type: "span-end",
      span: {
        id: `${id}-l`,
        traceId: id,
        endTime: at(min + 0.5),
        status: "ok",
        model: "claude-opus-5-5",
        usage: {
          promptTokens: 1000,
          completionTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      },
    },
  ];
}

describe.each(stores)("%s sessions", (_kind, store) => {
  let pid: string;
  beforeAll(async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "s", slug: `s-${crypto.randomUUID()}` })
      .returning();
    const [p] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "s", slug: "s" })
      .returning();
    pid = p?.id as string;
    await store.writeEvents(pid, [
      ...turn("a1", "sess-a", 0),
      ...turn("a2", "sess-a", 5, true),
      ...turn("b1", "sess-b", 10),
      ...turn("x1", undefined, 20),
    ]);
  });

  it("lists sessions, most recently active first, with totals", async () => {
    const list = await store.listSessions(pid);
    expect(list.map((s) => s.sessionId)).toEqual(["sess-b", "sess-a"]);
    const a = list[1];
    expect(a).toMatchObject({ traces: 2, errors: 1, userId: "u1", tokens: 2200 });
    expect(a?.costUsd).toBeGreaterThan(0);
    expect(a?.firstAt?.toISOString()).toBe(at(0));
    expect(a?.lastAt?.toISOString()).toBe(at(6));
    expect(JSON.stringify(a?.firstInput)).toContain("turn a1");
    expect(await store.listSessions(pid, { since: new Date(base + 30 * 60_000) })).toEqual([]);
  });

  it("filters traces by session", async () => {
    const { traces } = await store.listTraces(pid, { filters: { sessionId: "sess-a" } });
    expect(traces.map((t) => t.traceId)).toEqual(["a2", "a1"]);
  });
});
