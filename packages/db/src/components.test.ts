import type { IngestEvent } from "@agentscope/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { makeStores } from "../test/stores.ts";
import { createDb } from "./client.ts";
import { componentOf, mcpServerOf, parseComponent } from "./components.ts";
import { mergeEvents } from "./merge.ts";
import { organizations, projects } from "./schema.ts";
import type { SpanStore } from "./span-store.ts";

describe("componentOf", () => {
  const child = { parentId: "p" };
  it.each([
    [{ ...child, type: "tool", name: "Skill", attributes: { skill_name: "pdf" } }, "skill:pdf"],
    [{ ...child, type: "tool", name: "Skill" }, "skill:(unnamed)"],
    [
      { ...child, type: "custom", name: "x", attributes: { "skill.name": "refunds" } },
      "skill:refunds",
    ],
    [
      { ...child, type: "tool", name: "Agent", attributes: { subagent_type: "Explore" } },
      "agent:Explore",
    ],
    [{ ...child, type: "tool", name: "Task" }, "agent:(unnamed)"],
    [{ ...child, type: "tool", name: "mcp__github__create_issue" }, "mcp:github"],
    [{ ...child, type: "tool", name: "mcp__my_db__query" }, "mcp:my_db"],
    [{ ...child, type: "tool", name: "search", attributes: { "mcp.server": "docs" } }, "mcp:docs"],
    [{ ...child, type: "agent", name: "billing-agent" }, "agent:billing-agent"],
    [{ ...child, type: "tool", name: "Bash" }, "tool:Bash"],
    [{ ...child, type: "tool", name: "  lookup   order " }, "tool:lookup order"],
    [{ ...child, type: "llm", name: "x", attributes: { skill_name: "pdf" } }, null],
    [{ ...child, type: "custom", name: "x" }, null],
    [{ parentId: null, type: "tool", name: "Bash" }, null],
    [{ parentId: null, type: "agent", name: "root" }, null],
  ])("%j → %s", (input, expected) => {
    expect(componentOf(input)).toBe(expected);
  });

  it("caps the length", () => {
    expect(componentOf({ ...child, type: "tool", name: "x".repeat(500) })?.length).toBe(200);
  });

  it("parses MCP tool names and component strings", () => {
    expect(mcpServerOf("mcp__a__b__c")).toBe("a");
    expect(mcpServerOf("Bash")).toBeUndefined();
    expect(parseComponent("mcp:github")).toEqual({ kind: "mcp", name: "github" });
    expect(parseComponent("tool:a:b")).toEqual({ kind: "tool", name: "a:b" });
    expect(parseComponent("nope:x")).toBeNull();
    expect(parseComponent("skill:")).toBeNull();
    expect(parseComponent(null)).toBeNull();
  });

  it("is set by mergeEvents from the start event", () => {
    const [row] = mergeEvents("p", [
      {
        type: "span-start",
        span: {
          id: "s",
          traceId: "t",
          parentId: "r",
          name: "mcp__linear__search",
          type: "tool",
          startTime: new Date().toISOString(),
          tags: [],
          attributes: {},
        },
      },
    ]);
    expect(row?.component).toBe("mcp:linear");
  });
});

// ── Store ───────────────────────────────────────────────────────────────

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

interface Step {
  id: string;
  name: string;
  type?: "tool" | "agent";
  attributes?: Record<string, string>;
  error?: string;
  durMs?: number;
  /** Cost-bearing LLM call inside this step. */
  llmTokens?: number;
}

/** Root + one child per step (+ an LLM call under a step with `llmTokens`). */
function run(id: string, rootName: string, agoMs: number, steps: Step[], tags: string[] = []) {
  const root = `${id}-root`;
  const ev: IngestEvent[] = [
    {
      type: "span-start",
      span: {
        id: root,
        traceId: id,
        parentId: null,
        name: rootName,
        type: "agent",
        startTime: iso(agoMs),
        tags,
        attributes: {},
      },
    },
    { type: "span-end", span: { id: root, traceId: id, endTime: iso(agoMs - 5000), status: "ok" } },
  ];
  steps.forEach((s, i) => {
    const sid = `${id}-${s.id}`;
    ev.push(
      {
        type: "span-start",
        span: {
          id: sid,
          traceId: id,
          parentId: root,
          name: s.name,
          type: s.type ?? "tool",
          startTime: iso(agoMs - 10 * (i + 1)),
          tags: [],
          attributes: s.attributes ?? {},
        },
      },
      {
        type: "span-end",
        span: {
          id: sid,
          traceId: id,
          endTime: iso(agoMs - 10 * (i + 1) - (s.durMs ?? 100)),
          status: s.error ? "error" : "ok",
          errorMessage: s.error,
        },
      },
    );
    if (s.llmTokens)
      ev.push(
        {
          type: "span-start",
          span: {
            id: `${sid}-llm`,
            traceId: id,
            parentId: sid,
            name: "llm",
            type: "llm",
            startTime: iso(agoMs - 10 * (i + 1) - 1),
            model: "claude-opus-5-5",
            tags: [],
            attributes: {},
          },
        },
        {
          type: "span-end",
          span: {
            id: `${sid}-llm`,
            traceId: id,
            endTime: iso(agoMs - 10 * (i + 1) - 2),
            status: "ok",
            model: "claude-opus-5-5",
            usage: {
              promptTokens: s.llmTokens,
              completionTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        },
      );
  });
  return ev;
}

/** A `claude_code.tool.execution` child under a tool span. */
function execution(
  traceId: string,
  parentId: string,
  agoMs: number,
  durMs: number,
  error?: string,
) {
  const id = `${parentId}-exec`;
  return [
    {
      type: "span-start",
      span: {
        id,
        traceId,
        parentId,
        name: "claude_code.tool.execution",
        type: "custom",
        startTime: iso(agoMs),
        tags: [],
        attributes: {},
      },
    },
    {
      type: "span-end",
      span: {
        id,
        traceId,
        endTime: iso(agoMs - durMs),
        status: error ? "error" : "ok",
        errorMessage: error,
      },
    },
  ] satisfies IngestEvent[];
}

describe.each(stores)("%s components", (_kind, store: SpanStore) => {
  let pid: string;
  beforeAll(async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "c", slug: `c-${crypto.randomUUID()}` })
      .returning();
    if (!org) throw new Error("org");
    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, name: "c", slug: "c" })
      .returning();
    if (!project) throw new Error("project");
    pid = project.id;
    await store.writeEvents(pid, [
      ...run("t1", "claude_code.interaction", 5 * MIN, [
        { id: "gh", name: "mcp__github__create_issue", error: "403 Forbidden", durMs: 300 },
        { id: "sk", name: "Skill", attributes: { skill_name: "pdf" } },
        {
          id: "ag",
          name: "Agent",
          attributes: { subagent_type: "Explore" },
          llmTokens: 10_000,
        },
      ]),
      ...run("t2", "claude_code.interaction", 2 * DAY, [
        { id: "gh", name: "mcp__github__list_prs", durMs: 100 },
        { id: "sh", name: "Bash" },
      ]),
      ...run(
        "t3",
        "support-agent",
        10 * MIN,
        [{ id: "gh", name: "mcp__github__get_issue" }],
        ["eval"],
      ),
      // Claude Code: the tool span waits 60 s on a permission prompt, then its execution
      // child runs 200 ms and fails. The child's outcome and time count.
      ...run("t5", "claude_code.interaction", 20 * MIN, [
        { id: "ed", name: "Edit", durMs: 60_000 },
      ]),
      ...execution("t5", "t5-ed", 20 * MIN - 60_000, 200, "Error:ENOENT"),
      // Outside the window used below.
      ...run("old", "support-agent", 40 * DAY, [{ id: "sh", name: "Bash", error: "boom" }]),
    ]);
  });

  const since = new Date(now - 7 * DAY);

  it("lists components, failures first, with cost of calls inside", async () => {
    const rows = await store.getComponents(pid, { since });
    const by = Object.fromEntries(rows.map((r) => [r.component, r]));
    expect(rows[0]?.component).toBe("mcp:github");
    expect(by["mcp:github"]).toMatchObject({
      calls: 3,
      errors: 1,
      traces: 3,
      lastError: "403 Forbidden",
      lastErrorTraceId: "t1",
    });
    expect(by["mcp:github"]?.p95Ms).toBeGreaterThanOrEqual(100);
    expect(by["skill:pdf"]).toMatchObject({ calls: 1, errors: 0, lastError: null });
    // Opus 5.5 input $4/M → 10k tokens = $0.04.
    expect(by["agent:Explore"]?.costUsd).toBeCloseTo(0.04, 6);
    expect(by["tool:Bash"]).toMatchObject({ calls: 1, errors: 0 });
    expect(by["tool:Bash"]?.lastSeen).toBeInstanceOf(Date);
    expect(by["tool:Edit"]).toMatchObject({
      calls: 1,
      errors: 1,
      p95Ms: 200,
      lastError: "Error:ENOENT",
      lastErrorTraceId: "t5",
    });
  });

  it("filters by kind, env and root name", async () => {
    const mcp = await store.getComponents(pid, { since, kind: "mcp" });
    expect(mcp.map((r) => r.component)).toEqual(["mcp:github"]);
    const prod = await store.getComponents(pid, { since, env: "prod" });
    expect(prod.find((r) => r.component === "mcp:github")?.calls).toBe(2);
    const cc = await store.getComponents(pid, { since, rootName: "claude_code.interaction" });
    expect(cc.map((r) => r.component).sort()).toEqual([
      "agent:Explore",
      "mcp:github",
      "skill:pdf",
      "tool:Bash",
      "tool:Edit",
    ]);
  });

  it("counts calls per day", async () => {
    const days = await store.getComponentDays(pid, ["mcp:github", "tool:Bash", "tool:Edit"], {
      since,
    });
    expect(days.find((d) => d.component === "tool:Edit")?.errors).toBe(1);
    const gh = days.filter((d) => d.component === "mcp:github");
    expect(gh.reduce((n, d) => n + d.calls, 0)).toBe(3);
    expect(gh.reduce((n, d) => n + d.errors, 0)).toBe(1);
    expect(gh.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.day))).toBe(true);
    expect(await store.getComponentDays(pid, [], { since })).toEqual([]);
  });

  it("filters traces by component, and by its failure", async () => {
    const ids = async (component: string, status?: "error") =>
      (await store.listTraces(pid, { filters: { component, status } })).traces
        .map((t) => t.traceId)
        .sort();
    expect(await ids("mcp:github")).toEqual(["t1", "t2", "t3"]);
    expect(await ids("mcp:github", "error")).toEqual(["t1"]);
    expect(await ids("tool:Bash")).toEqual(["old", "t2"]);
    expect(await ids("tool:Bash", "error")).toEqual(["old"]);
    expect(await ids("skill:nope")).toEqual([]);
    expect(await ids("tool:Edit", "error")).toEqual(["t5"]);
  });
});
