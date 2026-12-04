import {
  type AlertRule,
  type ComponentRow,
  type OverviewPoint,
  worstComponent,
} from "@agentscope/db";
import { describe, expect, it } from "vitest";
import { checkAlerts, checkScoreDrop } from "./alerts.ts";

const rule = (o: Partial<AlertRule>): AlertRule => ({
  id: crypto.randomUUID(),
  projectId: "p1",
  name: "Errors",
  metric: "error_rate",
  threshold: "0.1",
  windowMinutes: 15,
  minTraces: 5,
  cooldownMinutes: 60,
  channel: "slack",
  encryptedUrl: "x",
  urlHint: "hooks.slack.com/…",
  enabled: true,
  state: "ok",
  lastValue: null,
  lastFiredAt: null,
  lastCheckedAt: null,
  createdAt: new Date(),
  ...o,
});
const totals = (o: Partial<OverviewPoint>): OverviewPoint => ({
  traces: 0,
  errors: 0,
  p50Ms: null,
  p95Ms: null,
  costUsd: 0,
  tokens: 0,
  ...o,
});

function harness(rules: AlertRule[], t: OverviewPoint, ok = true) {
  const posts: { url: string; body: { text: string } }[] = [];
  const records: { kind: string; delivered: boolean; message: string }[] = [];
  let queries = 0;
  const deps = {
    rules: async () => rules,
    totals: async (_projectId: string, _since: Date, _until: Date) => {
      queries++;
      return t;
    },
    projectName: async () => "acme/support",
    url: () => "https://hooks.slack.com/services/T/B/X",
    record: async (_r: AlertRule, o: { kind: string; delivered: boolean; message: string }) =>
      void records.push(o),
    touch: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response("ok", { status: ok ? 200 : 500 });
    }) as unknown as typeof fetch,
    appUrl: "https://app.example.com",
    now: () => new Date("2026-12-02T10:00:00Z"),
  };
  return { deps, posts, records, queries: () => queries };
}

const comp = (component: string, calls: number, errors: number): ComponentRow => ({
  component,
  calls,
  errors,
  traces: calls,
  costUsd: 0,
  p50Ms: null,
  p95Ms: null,
  lastSeen: null,
  lastError: errors ? "MCP error -32001: Request timed out\nstack" : null,
  lastErrorTraceId: null,
});

describe("tool_failures", () => {
  it("picks the worst component with enough calls", () => {
    const rows = [comp("tool:Bash", 100, 10), comp("mcp:sentry", 20, 8), comp("skill:pdf", 2, 2)];
    expect(worstComponent(rows, 5)?.row.component).toBe("mcp:sentry");
    expect(worstComponent(rows, 1)?.row.component).toBe("skill:pdf");
    expect(worstComponent(rows, 500)).toBeNull();
  });

  it("fires naming the component and its last error, linking to the Tools page", async () => {
    const h = harness(
      [rule({ metric: "tool_failures", name: "Flaky tools", threshold: "0.2" })],
      totals({}),
    );
    const deps = {
      ...h.deps,
      components: async () => [comp("tool:Bash", 100, 10), comp("mcp:sentry", 20, 8)],
    };
    expect(await checkAlerts(deps)).toEqual({ fired: 1, resolved: 0, digests: 0 });
    const text = h.posts[0]?.body.text ?? "";
    expect(text).toContain("tool / skill failure rate is 40.0% over the last 15 min, above 20.0%");
    expect(text).toContain(
      "mcp:sentry failed 8 of 20 calls. Last error: MCP error -32001: Request timed out",
    );
    expect(text).not.toContain("stack");
    expect(text).toContain("https://app.example.com/tools");
  });

  it("resolves when nothing qualifies any more", async () => {
    const h = harness(
      [
        rule({
          metric: "tool_failures",
          threshold: "0.2",
          state: "firing",
          lastFiredAt: new Date(0),
        }),
      ],
      totals({}),
    );
    const deps = { ...h.deps, components: async () => [comp("tool:Bash", 100, 1)] };
    expect(await checkAlerts(deps)).toEqual({ fired: 0, resolved: 1, digests: 0 });
  });
});

describe("checkAlerts", () => {
  it("fires once when the error rate crosses the threshold, posting Slack text", async () => {
    const h = harness([rule({})], totals({ traces: 20, errors: 5 }));
    expect(await checkAlerts(h.deps)).toEqual({ fired: 1, resolved: 0, digests: 0 });
    expect(h.posts[0]?.body.text).toContain(
      "error rate is 25.0% over the last 15 min, above 10.0%",
    );
    expect(h.posts[0]?.body.text).toContain("https://app.example.com/overview");
    expect(h.records[0]).toMatchObject({ kind: "fired", delivered: true });
  });

  it("doesn't judge error rate on too few traces; respects the cooldown; resolves", async () => {
    expect(
      (await checkAlerts(harness([rule({})], totals({ traces: 2, errors: 2 })).deps)).fired,
    ).toBe(0);
    const recent = rule({ state: "firing", lastFiredAt: new Date("2026-12-02T09:30:00Z") });
    expect(
      (await checkAlerts(harness([recent], totals({ traces: 20, errors: 10 })).deps)).fired,
    ).toBe(0);
    const old = rule({ state: "firing", lastFiredAt: new Date("2026-12-02T08:00:00Z") });
    expect((await checkAlerts(harness([old], totals({ traces: 20, errors: 10 })).deps)).fired).toBe(
      1,
    );
    const h = harness([rule({ state: "firing" })], totals({ traces: 20, errors: 0 }));
    expect(await checkAlerts(h.deps)).toEqual({ fired: 0, resolved: 1, digests: 0 });
    expect(h.posts[0]?.body.text).toMatch(/^✅ Resolved/);
  });

  it("shares one query per project + window and records failed deliveries", async () => {
    const h = harness(
      [
        rule({ metric: "cost_usd", threshold: "1" }),
        rule({ metric: "traces", threshold: "100" }),
        rule({ metric: "score_drop", threshold: "0.05" }), // handled on experiment save
      ],
      totals({ traces: 500, costUsd: 3 }),
      false,
    );
    expect(await checkAlerts(h.deps)).toEqual({ fired: 2, resolved: 0, digests: 0 });
    expect(h.queries()).toBe(1);
    expect(h.records.every((r) => r.delivered === false)).toBe(true);
  });
});

describe("checkScoreDrop", () => {
  it("alerts with a compare link when the eval score drops past the threshold", async () => {
    const h = harness([rule({ metric: "score_drop", threshold: "0.05" }), rule({})], totals({}));
    const fired = await checkScoreDrop(
      { id: "new", name: "pr-42", overall: 0.7 },
      {
        ...h.deps,
        projectName: async () => "acme/support",
        previous: async () => ({ id: "old", name: "main", overall: 0.9 }),
      },
    );
    expect(fired).toBe(1);
    expect(h.posts[0]?.body.text).toContain("eval score drop is 20 pts");
    expect(h.posts[0]?.body.text).toContain("/experiments/compare?a=old&b=new");
    const none = await checkScoreDrop(
      { id: "n", name: "x", overall: 0.88 },
      {
        ...h.deps,
        projectName: async () => "p",
        previous: async () => ({ id: "o", name: "m", overall: 0.9 }),
      },
    );
    expect(none).toBe(0);
  });
});

describe("cost spike + daily digest", () => {
  it("compares the window's cost per trace with the 7 days before it", async () => {
    const calls: [string, string][] = [];
    const h = harness(
      [rule({ metric: "cost_spike", threshold: "3", name: "Spend spike" })],
      totals({}),
    );
    h.deps.totals = async (_p: string, since: Date, until: Date) => {
      calls.push([since.toISOString(), until.toISOString()]);
      // window: $4 over 10 traces; baseline: $0.10/trace
      return since.toISOString() === "2026-12-02T09:45:00.000Z"
        ? totals({ traces: 10, costUsd: 4 })
        : totals({ traces: 1000, costUsd: 100 });
    };
    const r = await checkAlerts(h.deps);
    expect(r.fired).toBe(1);
    expect(calls).toEqual([
      ["2026-12-02T09:45:00.000Z", "2026-12-02T10:00:00.000Z"],
      ["2026-11-25T09:45:00.000Z", "2026-12-02T09:45:00.000Z"],
    ]);
    expect(h.posts[0]?.body.text).toContain("4.0× normal");
  });

  it("sends the digest once a day with yesterday's comparison and open issues", async () => {
    const r1 = rule({ metric: "daily_digest", name: "Daily digest", threshold: "0" });
    const h = harness([r1], totals({ traces: 50, costUsd: 2 }));
    const deps = { ...h.deps, openIssues: async () => 3 };
    expect(await checkAlerts(deps)).toMatchObject({ digests: 1, fired: 0 });
    expect(h.records[0]?.kind).toBe("digest");
    expect(h.posts[0]?.body.text).toMatch(/daily digest: acme\/support[\s\S]*3 open agent issues/);
    expect(h.queries()).toBe(2); // last 24 h + the 24 h before

    r1.lastFiredAt = new Date("2026-12-02T06:00:00Z"); // 4 h ago
    expect(await checkAlerts(deps)).toMatchObject({ digests: 0 });
    expect(h.posts).toHaveLength(1);
  });
});
