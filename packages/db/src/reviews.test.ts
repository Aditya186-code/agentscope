import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import { createScoreRule, saveOnlineScore } from "./online-scores.ts";
import {
  enqueueReviews,
  getReview,
  judgeAgreement,
  lowScoreTraceIds,
  nextReview,
  recentReviews,
  reviewCounts,
  reviewForTrace,
  skipReview,
  submitReview,
} from "./reviews.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());

async function project() {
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

let pid: string;
let other: string;
beforeAll(async () => {
  pid = await project();
  other = await project();
});

describe("review queue", () => {
  it("queues runs once, in order; skip moves to the back; verdicts are counted", async () => {
    expect(
      await enqueueReviews(db, pid, [
        { traceId: "t1", reason: "failed" },
        { traceId: "t2", reason: "manual" },
      ]),
    ).toBe(2);
    // already queued → ignored
    expect(await enqueueReviews(db, pid, [{ traceId: "t1", reason: "sample" }])).toBe(0);

    const first = await nextReview(db, pid);
    expect(first).toMatchObject({ traceId: "t1", reason: "failed", status: "pending" });
    expect(await skipReview(db, pid, first?.id as string)).toBe(true);
    const second = await nextReview(db, pid);
    expect(second?.traceId).toBe("t2");

    expect(
      await submitReview(db, pid, second?.id as string, {
        verdict: "bad",
        note: "  wrong refund amount  ",
        reviewer: "u1",
      }),
    ).toBe(true);
    expect(await reviewForTrace(db, pid, "t2")).toMatchObject({
      verdict: "bad",
      note: "wrong refund amount",
      reviewedBy: "u1",
      status: "done",
    });
    expect((await nextReview(db, pid))?.traceId).toBe("t1");
    expect(await reviewCounts(db, pid)).toEqual({ pending: 1, good: 0, bad: 1 });
    expect((await recentReviews(db, pid)).map((r) => r.traceId)).toEqual(["t2"]);
    // a reviewed item can't be skipped back into the queue
    expect(await skipReview(db, pid, second?.id as string)).toBe(false);
  });

  it("is scoped to the project", async () => {
    const item = await nextReview(db, pid);
    expect(await getReview(db, other, item?.id as string)).toBeNull();
    expect(
      await submitReview(db, other, item?.id as string, { verdict: "good", reviewer: "u2" }),
    ).toBe(false);
    expect(await nextReview(db, other)).toBeNull();
  });

  it("finds low-scoring runs, worst first", async () => {
    const rule = await createScoreRule(db, pid, {
      name: "helpful",
      sampleRate: 1,
      rubric: "x",
      monthlyBudgetUsd: 1,
    });
    for (const [traceId, score] of [
      ["ok", 0.9],
      ["meh", 0.4],
      ["bad", 0.1],
    ] as const)
      await saveOnlineScore(db, pid, {
        ruleId: rule.id,
        traceId,
        score,
        judgedBy: "rule",
        costUsd: 0,
      });
    expect(
      await lowScoreTraceIds(db, pid, {
        max: 0.5,
        since: new Date(Date.now() - 60_000),
        limit: 10,
      }),
    ).toEqual(["bad", "meh"]);
    expect(await lowScoreTraceIds(db, other, { max: 0.5, since: new Date(0), limit: 10 })).toEqual(
      [],
    );
  });

  it("measures how often each judge agrees with human verdicts", async () => {
    // "bad" scored 0.1 and "meh" 0.4 (judge fails both); "ok" 0.9 (judge passes).
    await enqueueReviews(db, pid, [
      { traceId: "ok", reason: "sample" },
      { traceId: "meh", reason: "sample" },
      { traceId: "bad", reason: "sample" },
    ]);
    const judge = async (traceId: string, verdict: "good" | "bad") => {
      const item = await reviewForTrace(db, pid, traceId);
      await submitReview(db, pid, item?.id as string, { verdict, reviewer: "u1" });
    };
    await judge("ok", "good"); // agree
    await judge("meh", "good"); // disagree: judge failed a good run
    await judge("bad", "bad"); // agree
    expect(await judgeAgreement(db, pid)).toEqual([{ rule: "helpful", reviewed: 3, agree: 2 }]);
    expect(await judgeAgreement(db, other)).toEqual([]);
  });
});
