import type { IngestEvent } from "@agentscope/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { makeStores } from "../test/stores.ts";
import { createDb } from "./client.ts";
import { organizations, projects } from "./schema.ts";
import type { SpanStore } from "./span-store.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
const { stores, close } = makeStores(db);
afterAll(async () => {
  await close();
  await client.end();
});

const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** One Claude Code prompt: an LLM call, optionally a failed tool and a permission wait. */
function prompt(o: {
  id: string;
  user: string;
  session: string;
  repo?: string;
  agoMs: number;
  model?: string;
  tokens?: number;
  failTool?: boolean;
  waitMs?: number;
  reject?: boolean;
  root?: string;
}): IngestEvent[] {
  const root = `${o.id}-r`;
  const start = (
    id: string,
    parentId: string | null,
    name: string,
    type: "agent" | "llm" | "tool" | "custom",
    ago: number,
    extra = {},
  ) =>
    ({
      type: "span-start",
      span: {
        id,
        traceId: o.id,
        parentId,
        name,
        type,
        startTime: iso(ago),
        tags: [],
        attributes: {},
        ...extra,
      },
    }) as IngestEvent;
  const end = (id: string, ago: number, extra = {}) =>
    ({
      type: "span-end",
      span: { id, traceId: o.id, endTime: iso(ago), status: "ok", ...extra },
    }) as IngestEvent;
  const ev: IngestEvent[] = [
    start(root, null, o.root ?? "claude_code.interaction", "agent", o.agoMs, {
      userId: o.user,
      sessionId: o.session,
      tags: o.repo ? [`repo:${o.repo}`] : [],
    }),
    end(root, o.agoMs - 10_000),
    start(`${o.id}-l`, root, "claude_code.llm_request", "llm", o.agoMs - 100, {
      model: o.model ?? "claude-opus-5-5",
    }),
    end(`${o.id}-l`, o.agoMs - 200, {
      model: o.model ?? "claude-opus-5-5",
      usage: {
        promptTokens: o.tokens ?? 10_000,
        completionTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    }),
  ];
  if (o.failTool)
    ev.push(
      start(`${o.id}-t`, root, "Bash", "tool", o.agoMs - 300),
      end(`${o.id}-t`, o.agoMs - 400, { status: "error", errorMessage: "ShellError" }),
    );
  if (o.waitMs)
    ev.push(
      start(`${o.id}-w`, root, "claude_code.tool.blocked_on_user", "custom", o.agoMs - 500, {
        attributes: { decision: o.reject ? "reject" : "accept" },
      }),
      end(`${o.id}-w`, o.agoMs - 500 - o.waitMs),
    );
  return ev;
}

describe.each(stores)("%s Claude Code usage", (_kind, store: SpanStore) => {
  let pid: string;
  beforeAll(async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "cc", slug: `cc-${crypto.randomUUID()}` })
      .returning();
    if (!org) throw new Error("org");
    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, name: "cc", slug: "cc" })
      .returning();
    if (!project) throw new Error("project");
    pid = project.id;
    await store.writeEvents(pid, [
      // Opus 5.5 input $4/M: 10k tokens = $0.04, 20k = $0.08.
      ...prompt({
        id: "a1",
        user: "maya@x",
        session: "s1",
        repo: "acme/api",
        agoMs: 10 * MIN,
        waitMs: 4000,
      }),
      ...prompt({
        id: "a2",
        user: "maya@x",
        session: "s1",
        repo: "acme/api",
        agoMs: 8 * MIN,
        tokens: 20_000,
        failTool: true,
      }),
      ...prompt({
        id: "a3",
        user: "sam@x",
        session: "s2",
        repo: "acme/web",
        agoMs: 2 * DAY,
        waitMs: 1000,
        reject: true,
      }),
      ...prompt({
        id: "a4",
        user: "sam@x",
        session: "s3",
        agoMs: 3 * DAY,
        model: "claude-sonnet-5-5",
      }),
      // Not Claude Code, and outside the window: both ignored.
      ...prompt({ id: "b1", user: "bot", session: "x", agoMs: 5 * MIN, root: "support-agent" }),
      ...prompt({ id: "old", user: "maya@x", session: "s0", agoMs: 40 * DAY }),
    ]);
  });

  it("totals, developers, repos, days, waits and models", async () => {
    const u = await store.getCodingUsage(pid, { since: new Date(now - 7 * DAY) });
    expect(u.totals).toMatchObject({ prompts: 4, sessions: 3, developers: 2, failed: 1 });
    expect(u.totals.costUsd).toBeGreaterThan(0.15);
    expect(u.totals.tokens).toBe(50_000);
    expect(u.totals.lastAt).toBeInstanceOf(Date);

    expect(u.byUser.map((g) => [g.key, g.prompts, g.sessions, g.failed])).toEqual([
      ["maya@x", 2, 1, 1],
      ["sam@x", 2, 2, 0],
    ]);
    expect(u.byUser[0]?.costUsd).toBeCloseTo(0.12, 6);
    expect(u.byRepo.map((g) => [g.key, g.prompts])).toEqual([
      ["acme/api", 2],
      ["acme/web", 1],
    ]);
    expect(u.daily.map((d) => d.prompts).reduce((a, b) => a + b, 0)).toBe(4);
    expect(u.daily.map((d) => d.key)).toEqual([...u.daily.map((d) => d.key)].sort());

    expect(u.waits.count).toBe(2);
    expect(u.waits.rejected).toBe(1);
    expect(u.waits.totalMs).toBeGreaterThanOrEqual(4900);
    expect(u.waits.totalMs).toBeLessThanOrEqual(5100);

    expect(u.models.map((m) => [m.model, m.calls])).toEqual([
      ["claude-opus-5-5", 3],
      ["claude-sonnet-5-5", 1],
    ]);
  });

  it("is empty for a window without Claude Code runs", async () => {
    const u = await store.getCodingUsage(pid, {
      since: new Date(now - 100 * DAY),
      until: new Date(now - 50 * DAY),
    });
    expect(u.totals.prompts).toBe(0);
    expect(u.byUser).toEqual([]);
    expect(u.waits).toEqual({ count: 0, totalMs: 0, rejected: 0 });
    expect(u.models).toEqual([]);
  });
});
