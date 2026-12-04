import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import {
  createScoreRule,
  deleteScoreRule,
  enabledScoreRules,
  hasOnlineScore,
  listScoreRules,
  monthStart,
  onlineScoresForTrace,
  onlineScoresForTraces,
  ruleSpend,
  saveOnlineScore,
  setScoreRuleEnabled,
  traceQuality,
} from "./online-scores.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
let pid: string;
beforeAll(async () => {
  const [org] = await db
    .insert(organizations)
    .values({ name: "o", slug: `o-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "o", slug: "o" })
    .returning();
  pid = p?.id as string;
});

describe("online scores", () => {
  it("creates rules, records scores once, and reports spend and averages", async () => {
    await expect(
      createScoreRule(db, pid, { name: "x", rubric: "r", sampleRate: 2, monthlyBudgetUsd: 1 }),
    ).rejects.toThrow();
    const rule = await createScoreRule(db, pid, {
      name: " Helpful ",
      agent: "support",
      rubric: "Answers the question",
      sampleRate: 0.1,
      monthlyBudgetUsd: 5,
    });
    expect(rule).toMatchObject({ name: "Helpful", model: "claude-haiku-5-5", escalate: true });

    await saveOnlineScore(db, pid, {
      ruleId: rule.id,
      traceId: "t1",
      score: 1,
      judgedBy: "claude-haiku-5-5",
      costUsd: 0.002,
    });
    await saveOnlineScore(db, pid, {
      ruleId: rule.id,
      traceId: "t1",
      score: 0,
      judgedBy: "x",
      costUsd: 9,
    });
    await saveOnlineScore(db, pid, {
      ruleId: rule.id,
      traceId: "t2",
      score: 0,
      reason: "run failed",
      judgedBy: "rule",
      costUsd: 0,
    });

    expect(await hasOnlineScore(db, rule.id, "t1")).toBe(true);
    expect(await ruleSpend(db, rule.id)).toBeCloseTo(0.002);
    const [stats] = await listScoreRules(db, pid);
    expect(stats).toMatchObject({ scored: 2, avgScore: 0.5, failing: 1 });
    expect(stats?.spendUsd).toBeCloseTo(0.002);
    expect(await onlineScoresForTrace(db, pid, "t2")).toEqual([
      { rule: "Helpful", score: 0, reason: "run failed", judgedBy: "rule", costUsd: 0 },
    ]);
    const many = await onlineScoresForTraces(db, pid, ["t1", "t2", "nope"]);
    expect([...many.keys()].sort()).toEqual(["t1", "t2"]);
    expect(many.get("t2")?.[0]).toMatchObject({ rule: "Helpful", score: 0 });

    expect(await traceQuality(db, pid, ["t1", "t2", "t3"])).toEqual({
      scored: 2,
      avgScore: 0.5,
      issueRuns: 0,
    });
    expect(await traceQuality(db, pid, [])).toEqual({ scored: 0, avgScore: null, issueRuns: 0 });

    await setScoreRuleEnabled(db, pid, rule.id, false);
    expect(await enabledScoreRules(db, pid)).toEqual([]);
    await deleteScoreRule(db, pid, rule.id);
    expect(await listScoreRules(db, pid)).toEqual([]);
  });

  it("month starts at UTC midnight on the 1st", () => {
    expect(monthStart(new Date("2026-12-03T10:00:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });
});
