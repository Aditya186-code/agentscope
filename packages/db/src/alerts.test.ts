import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import {
  alertMetricValue,
  alertUrl,
  createAlertRule,
  decideAlert,
  deleteAlertRule,
  digestDue,
  digestMessage,
  getAlertRule,
  listAlertEvents,
  listAlertRules,
  recordAlert,
  setAlertRuleEnabled,
} from "./alerts.ts";
import { createDb } from "./client.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
const KEY = randomBytes(32);

async function project() {
  const [org] = await db
    .insert(organizations)
    .values({ name: "a", slug: `a-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "a", slug: "a" })
    .returning();
  return p?.id as string;
}

let pid: string;
let other: string;
beforeAll(async () => {
  pid = await project();
  other = await project();
});

describe("alert rules", () => {
  it("stores the webhook encrypted, lists without it, scoped to the project", async () => {
    const url = "https://hooks.slack.com/services/T000/B000/XXXXsecret";
    const r = await createAlertRule(
      db,
      pid,
      { name: "Errors", metric: "error_rate", threshold: 0.1, channel: "slack", url },
      KEY,
    );
    expect(r.encryptedUrl).not.toContain("secret");
    expect(alertUrl(r, KEY)).toBe(url);
    const [listed] = await listAlertRules(db, pid);
    expect(listed).not.toHaveProperty("encryptedUrl");
    expect(listed).toMatchObject({ urlHint: "hooks.slack.com/…cret", windowMinutes: 15 });
    expect(await listAlertRules(db, other)).toEqual([]);
    expect(await getAlertRule(db, other, r.id)).toBeNull();
    expect(await setAlertRuleEnabled(db, other, r.id, false)).toBe(false);
    expect(await deleteAlertRule(db, other, r.id)).toBe(false);
  });

  it("rejects http URLs in production and negative thresholds", async () => {
    await expect(
      createAlertRule(
        db,
        pid,
        {
          name: "x",
          metric: "traces",
          threshold: -1,
          channel: "webhook",
          url: "https://a.example",
        },
        KEY,
      ),
    ).rejects.toThrow(/Threshold/);
    await expect(
      createAlertRule(
        db,
        pid,
        {
          name: "x",
          metric: "traces",
          threshold: 1,
          channel: "webhook",
          url: "http://evil.example",
        },
        KEY,
      ),
    ).rejects.toThrow(/https/);
  });

  it("records firing state and events", async () => {
    const r = await createAlertRule(
      db,
      pid,
      {
        name: "Cost",
        metric: "cost_usd",
        threshold: 5,
        channel: "webhook",
        url: "https://ops.example/hook",
      },
      KEY,
    );
    const now = new Date();
    await recordAlert(db, r, {
      kind: "fired",
      value: 7.5,
      message: "cost high",
      delivered: true,
      now,
    });
    expect((await getAlertRule(db, pid, r.id))?.state).toBe("firing");
    const [ev] = await listAlertEvents(db, pid);
    expect(ev).toMatchObject({ ruleName: "Cost", kind: "fired", delivered: true });
  });

  it("a digest stamps lastFiredAt but never puts the rule in the firing state", async () => {
    const r = await createAlertRule(
      db,
      pid,
      {
        name: "Digest",
        metric: "daily_digest",
        threshold: 0,
        channel: "slack",
        url: "https://hooks.slack.com/x",
      },
      KEY,
    );
    const now = new Date();
    await recordAlert(db, r, {
      kind: "digest",
      value: 12,
      message: "📊 digest",
      delivered: true,
      now,
    });
    const after = await getAlertRule(db, pid, r.id);
    expect(after?.state).toBe("ok");
    expect(after?.lastFiredAt?.getTime()).toBe(now.getTime());
  });
});

describe("alert evaluation", () => {
  const t = { traces: 10, errors: 3, p50Ms: 100, p95Ms: 900, costUsd: 2, tokens: 0 };
  it("computes metrics, needing enough traces for rates", () => {
    expect(alertMetricValue({ metric: "error_rate", minTraces: 5 }, t)).toBeCloseTo(0.3);
    expect(alertMetricValue({ metric: "error_rate", minTraces: 20 }, t)).toBeNull();
    expect(alertMetricValue({ metric: "p95_ms", minTraces: 5 }, t)).toBe(900);
    expect(alertMetricValue({ metric: "cost_usd", minTraces: 5 }, t)).toBe(2);
  });
  it("fires on crossing, waits out the cooldown, resolves", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    const base = { threshold: "0.1", cooldownMinutes: 60, lastFiredAt: null };
    expect(decideAlert({ ...base, state: "ok" }, 0.3, now)).toBe("fire");
    expect(decideAlert({ ...base, state: "ok" }, 0.05, now)).toBe("none");
    expect(
      decideAlert(
        { ...base, state: "firing", lastFiredAt: new Date("2026-12-02T11:30:00Z") },
        0.3,
        now,
      ),
    ).toBe("none");
    expect(
      decideAlert(
        { ...base, state: "firing", lastFiredAt: new Date("2026-12-02T10:00:00Z") },
        0.3,
        now,
      ),
    ).toBe("fire");
    expect(decideAlert({ ...base, state: "firing" }, 0.05, now)).toBe("resolve");
    expect(decideAlert({ ...base, state: "firing" }, null, now)).toBe("none");
  });
});

describe("cost spike + daily digest", () => {
  const pt = (traces: number, costUsd: number, errors = 0, p95Ms: number | null = 1000) => ({
    traces,
    errors,
    p50Ms: null,
    p95Ms,
    costUsd,
    tokens: 0,
  });
  const spike = { metric: "cost_spike" as const, minTraces: 5 };

  it("compares cost per trace with the baseline's", () => {
    // normal: $0.10/trace; now: $0.35/trace → 3.5×
    expect(alertMetricValue(spike, pt(10, 3.5), pt(1000, 100))).toBeCloseTo(3.5);
    // more traffic at the same cost per trace is not a spike
    expect(alertMetricValue(spike, pt(500, 50), pt(1000, 100))).toBeCloseTo(1);
  });

  it("stays quiet without enough data", () => {
    expect(alertMetricValue(spike, pt(2, 10), pt(1000, 100))).toBeNull(); // too few traces now
    expect(alertMetricValue(spike, pt(10, 3), pt(0, 0))).toBeNull(); // no history yet
    expect(alertMetricValue(spike, pt(10, 3), pt(100, 0))).toBeNull(); // history cost nothing
    expect(alertMetricValue(spike, pt(10, 3))).toBeNull(); // no baseline passed
  });

  it("sends a digest right away, then once a day", () => {
    const now = new Date("2026-12-03T09:00:00Z");
    expect(digestDue({ lastFiredAt: null }, now)).toBe(true);
    expect(digestDue({ lastFiredAt: new Date("2026-12-03T01:00:00Z") }, now)).toBe(false);
    expect(digestDue({ lastFiredAt: new Date("2026-12-02T09:00:30Z") }, now)).toBe(true); // 1 check of slack
  });

  it("writes a readable digest with day-over-day changes", () => {
    const msg = digestMessage({
      project: "acme/support",
      today: pt(120, 6, 12, 2400),
      yesterday: pt(100, 4, 5, 1800),
      openIssues: 1,
      url: "https://app.example.com/overview",
    });
    expect(msg.split("\n")).toEqual([
      "📊 AgentScope daily digest: acme/support",
      "• 120 traces (+20%)",
      "• 10.0% errors (was 5.0%)",
      "• $6.00 spent (+50%)",
      "• p95 2.4 s (was 1.8 s)",
      "• 1 open agent issue",
      "https://app.example.com/overview",
    ]);
    expect(
      digestMessage({
        project: "p",
        today: pt(0, 0, 0, null),
        yesterday: pt(0, 0, 0, null),
        openIssues: 0,
      }),
    ).toContain("• 0 traces\n");
  });
});
