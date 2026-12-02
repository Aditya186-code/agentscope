import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import {
  alertMetricValue,
  alertUrl,
  createAlertRule,
  decideAlert,
  deleteAlertRule,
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
