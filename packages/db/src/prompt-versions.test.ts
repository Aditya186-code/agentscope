import type { IngestEvent } from "@agentscope/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { makeStores } from "../test/stores.ts";
import { createDb } from "./client.ts";
import { promptVersion } from "./prompt-version.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
const { stores, close } = makeStores(db);
afterAll(async () => {
  await close();
  await client.end();
});

const base = Date.now() - 60 * 60_000;
const at = (min: number) => new Date(base + min * 60_000).toISOString();

/** A trace with one LLM call using `system`; optional user-named version. */
function run(
  id: string,
  system: string,
  min: number,
  o: { fail?: boolean; named?: string } = {},
): IngestEvent[] {
  return [
    {
      type: "span-start",
      span: {
        id: `${id}-r`,
        traceId: id,
        parentId: null,
        name: "agent",
        type: "agent",
        startTime: at(min),
        tags: [],
        attributes: {},
      },
    },
    { type: "span-end", span: { id: `${id}-r`, traceId: id, endTime: at(min + 1), status: "ok" } },
    {
      type: "span-start",
      span: {
        id: `${id}-l`,
        traceId: id,
        parentId: `${id}-r`,
        name: "messages.create",
        type: "llm",
        startTime: at(min),
        model: "claude-opus-5-5",
        input: { system, messages: [{ role: "user", content: `q ${id}` }] },
        tags: [],
        attributes: o.named ? { "prompt.version": o.named } : {},
      },
    },
    {
      type: "span-end",
      span: {
        id: `${id}-l`,
        traceId: id,
        endTime: at(min + 0.5),
        status: o.fail ? "error" : "ok",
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

const v1 = promptVersion({ system: "Be brief." }) as string;
const v2 = promptVersion({ system: "Be brief. Ask for the order number." }) as string;

describe.each(stores)("%s prompt versions", (_kind, store) => {
  let pid: string;
  beforeAll(async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "p", slug: `p-${crypto.randomUUID()}` })
      .returning();
    const [p] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "p", slug: "p" })
      .returning();
    pid = p?.id as string;
    await store.writeEvents(pid, [
      ...run("a", "Be brief.", 0),
      ...run("b", "Be brief.", 5, { fail: true }),
      ...run("c", "Be brief. Ask for the order number.", 10),
      ...run("d", "anything", 15, { named: "support-v12" }),
    ]);
  });

  it("groups LLM calls by prompt version with stats", async () => {
    const list = await store.listPromptVersions(pid);
    expect(list.map((v) => v.version)).toEqual(["support-v12", v2, v1]);
    const first = list[2];
    expect(first).toMatchObject({
      calls: 2,
      traces: 2,
      errors: 1,
      model: "claude-opus-5-5",
      tokens: 2200,
      sampleTraceId: "b",
      sampleSpanId: "b-l",
    });
    expect(first?.avgMs).toBeCloseTo(30_000, -2);
    expect(first?.costUsd).toBeGreaterThan(0);
  });

  it("filters traces by prompt version", async () => {
    const { traces } = await store.listTraces(pid, { filters: { promptVersion: v1 } });
    expect(traces.map((t) => t.traceId)).toEqual(["b", "a"]);
    expect(await store.promptVersionTraceIds(pid, v1)).toEqual(["b", "a"]);
  });

  it("sums LLM usage per model and prompt version", async () => {
    const rows = await store.getLlmUsage(pid, new Date(base - 60_000));
    const r = rows.find((x) => x.promptVersion === v1);
    expect(r).toMatchObject({
      model: "claude-opus-5-5",
      calls: 2,
      inputTokens: 2000,
      outputTokens: 200,
      minPromptTokens: 1000,
    });
    expect(r?.costUsd).toBeGreaterThan(0);
    expect(rows).toHaveLength(3);
  });
});
