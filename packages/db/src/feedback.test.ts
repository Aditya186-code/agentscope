import { afterAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import { feedbackForTrace, negativeFeedbackTraceIds, saveFeedback } from "./feedback.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());

async function newProject() {
  const [org] = await db
    .insert(organizations)
    .values({ name: "f", slug: `f-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "f", slug: "f" })
    .returning();
  return p?.id as string;
}

describe("feedback", () => {
  it("one per trace and user: sending again replaces it; anonymous counts as one user", async () => {
    const pid = await newProject();
    await saveFeedback(db, pid, { traceId: "t1", score: "up", userId: "u1" });
    await saveFeedback(db, pid, { traceId: "t1", score: "down", comment: " wrong ", userId: "u1" });
    await saveFeedback(db, pid, { traceId: "t1", score: 0.75, userId: "u2" });
    await saveFeedback(db, pid, { traceId: "t1", score: "up" });
    const rows = await feedbackForTrace(db, pid, "t1");
    expect(rows.map((r) => [r.endUserId, r.value, r.comment]).sort()).toEqual([
      ["", 1, null],
      ["u1", 0, "wrong"],
      ["u2", 0.75, null],
    ]);
    expect(await feedbackForTrace(db, await newProject(), "t1")).toEqual([]);
  });

  it("lists traces with a thumbs down since a date, newest first, once each", async () => {
    const pid = await newProject();
    await saveFeedback(db, pid, { traceId: "a", score: "down", userId: "x" });
    await saveFeedback(db, pid, { traceId: "b", score: "up" });
    await saveFeedback(db, pid, { traceId: "c", score: 0.2, userId: "x" });
    await saveFeedback(db, pid, { traceId: "c", score: "down", userId: "y" });
    expect(await negativeFeedbackTraceIds(db, pid, new Date(Date.now() - 60_000))).toEqual([
      "c",
      "a",
    ]);
    expect(await negativeFeedbackTraceIds(db, pid, new Date(Date.now() + 60_000))).toEqual([]);
  });
});
