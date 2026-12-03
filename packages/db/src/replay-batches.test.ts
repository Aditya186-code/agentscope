import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import {
  createReplayBatch,
  getReplayBatch,
  listReplayBatches,
  setReplayVerdict,
} from "./replay-batches.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
let pid: string;
beforeAll(async () => {
  const [org] = await db
    .insert(organizations)
    .values({ name: "b", slug: `b-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "b", slug: "b" })
    .returning();
  pid = p?.id as string;
});

describe("replay batches", () => {
  it("creates a batch with items, records verdicts, lists counts", async () => {
    const b = await createReplayBatch(db, pid, {
      name: "Ask for the order id",
      source: "prompt:abcd1234",
      edits: { system: "Ask first." },
      items: [
        { originalTraceId: "t1", spanId: "s1", replayTraceId: "r1" },
        { originalTraceId: "t2", spanId: "s2", replayTraceId: "r2" },
      ],
    });
    await setReplayVerdict(db, b.id, "r1", "fixed", null);
    const got = await getReplayBatch(db, pid, b.id);
    expect(got?.items.map((i) => i.verdict)).toEqual(["fixed", null]);
    expect(await getReplayBatch(db, crypto.randomUUID(), b.id)).toBeNull();
    expect(await listReplayBatches(db, pid)).toMatchObject([
      { id: b.id, total: 2, done: 1, fixed: 1, broke: 0 },
    ]);
  });
});
