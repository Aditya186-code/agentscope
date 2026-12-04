import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import { type DetectSpan, detectIssues, normalizeMessage } from "./issue-detect.ts";
import {
  getIssue,
  issueDailyCounts,
  issueDailyCountsMany,
  issuesForTrace,
  listIssues,
  listIssueTraces,
  recordDetection,
  setIssueStatus,
} from "./issues.ts";
import { organizations, projects } from "./schema.ts";

const t0 = new Date("2026-12-02T10:00:00Z");
const at = (ms: number) => new Date(t0.getTime() + ms);
let n = 0;
const span = (o: Partial<DetectSpan>): DetectSpan => ({
  id: `s${++n}`,
  parentId: "root",
  name: "step",
  type: "custom",
  status: "ok",
  errorMessage: null,
  startTime: at(n * 10),
  endTime: at(n * 10 + 5),
  input: null,
  output: null,
  costUsd: null,
  ...o,
});
const root = (o: Partial<DetectSpan> = {}) =>
  span({ id: "root", parentId: null, name: "support-agent", type: "agent", startTime: t0, ...o });
const kinds = (spans: DetectSpan[], opts = {}) => detectIssues(spans, opts).map((d) => d.kind);

describe("detectIssues", () => {
  it("a clean run has no issues", () => {
    expect(kinds([root(), span({ type: "llm" }), span({ type: "tool", name: "lookup" })])).toEqual(
      [],
    );
  });

  it("failed run: blames the deepest, earliest failed step; groups by normalized message", () => {
    const a = detectIssues([
      root({ status: "error", errorMessage: "agent failed" }),
      span({
        id: "t1",
        type: "tool",
        name: "issue_refund",
        status: "error",
        errorMessage: "Order 4471 not found",
      }),
    ]);
    const b = detectIssues([
      root({ status: "error", errorMessage: "agent failed" }),
      span({
        id: "t2",
        type: "tool",
        name: "issue_refund",
        status: "error",
        errorMessage: "Order 9 not found",
      }),
    ]);
    expect(a[0]).toMatchObject({ kind: "error", spanId: "t1", culprit: "issue_refund" });
    expect(a[0]?.title).toBe("issue_refund: Order 4471 not found");
    expect(a[0]?.fingerprint).toBe(b[0]?.fingerprint);
  });

  it("tool failed but the run says ok → swallowed (once per tool)", () => {
    const d = detectIssues([
      root(),
      span({ type: "tool", name: "search", status: "error", errorMessage: "timeout" }),
      span({ type: "tool", name: "search", status: "error", errorMessage: "timeout" }),
    ]);
    expect(d.map((x) => x.kind)).toEqual(["swallowed_tool_error"]);
  });

  it("same tool + same args 3× → loop; different args don't count", () => {
    const same = [1, 2, 3].map(() =>
      span({ type: "tool", name: "search", input: { q: "a", n: 1 } }),
    );
    // key order doesn't matter
    same[2] = { ...(same[2] as DetectSpan), input: { n: 1, q: "a" } };
    expect(kinds([root(), ...same])).toEqual(["tool_loop"]);
    const diff = [1, 2, 3].map((i) => span({ type: "tool", name: "search", input: { q: i } }));
    expect(kinds([root(), ...diff])).toEqual([]);
  });

  it("runaway, truncated, unknown tool, expensive", () => {
    const llm = Array.from({ length: 25 }, () => span({ type: "llm", name: "claude" }));
    expect(kinds([root(), ...llm])).toEqual(["runaway"]);
    expect(
      kinds([root(), span({ type: "llm", output: { stop_reason: "max_tokens", content: [] } })]),
    ).toEqual(["truncated"]);
    expect(
      kinds([
        root(),
        span({
          type: "llm",
          input: { tools: [{ name: "lookup_order" }] },
          output: { content: [{ type: "tool_use", name: "refund_everything", input: {} }] },
        }),
      ]),
    ).toEqual(["unknown_tool"]);
    expect(
      kinds([root(), span({ type: "llm", costUsd: "0.7" }), span({ type: "llm", costUsd: 0.4 })]),
    ).toEqual(["expensive"]);
    expect(kinds([root(), span({ type: "llm", costUsd: 3 })], { maxCostUsd: 0 })).toEqual([]);
  });

  it("an unfinished run is stuck only after 10 minutes, and nothing else is judged", () => {
    const r = root({ endTime: null });
    expect(kinds([r], { now: at(5 * 60_000) })).toEqual([]);
    expect(kinds([r, span({ type: "tool", status: "error" })], { now: at(11 * 60_000) })).toEqual([
      "stuck",
    ]);
  });

  it("normalizes ids and numbers out of messages", () => {
    expect(
      normalizeMessage("Order 4471 not found (req 0b7f3c52-6c1d-4f43-8d55-1f8a6a2f9e77)"),
    ).toBe("Order <n> not found (req <id>)");
  });
});

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
let pid: string;
let other: string;
beforeAll(async () => {
  const mk = async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "i", slug: `i-${crypto.randomUUID()}` })
      .returning();
    const [p] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "i", slug: "i" })
      .returning();
    return p?.id as string;
  };
  pid = await mk();
  other = await mk();
});

describe("issue grouping", () => {
  const det = (spanId = "t1") => ({
    kind: "tool_loop" as const,
    fingerprint: `tool_loop|agent|search-${pid}`,
    title: "search called 3× with the same arguments",
    agent: "agent",
    spanId,
    culprit: "search",
  });

  it("groups traces into one issue, counts each trace once, reopens when resolved", async () => {
    const a = await recordDetection(db, pid, "trace-a", det(), at(0));
    expect(a.event).toBe("new");
    expect((await recordDetection(db, pid, "trace-a", det(), at(1000))).event).toBeNull();
    const b = await recordDetection(db, pid, "trace-b", det("t9"), at(2000));
    expect(b.event).toBeNull();
    expect(b.issue).toMatchObject({ count: 2, lastTraceId: "trace-b", lastSpanId: "t9" });

    expect(await setIssueStatus(db, other, [a.issue.id], "resolved")).toBe(0);
    expect(await setIssueStatus(db, pid, [a.issue.id], "resolved")).toBe(1);
    expect((await listIssues(db, pid, { status: "open" })).map((i) => i.id)).not.toContain(
      a.issue.id,
    );
    const c = await recordDetection(db, pid, "trace-c", det(), at(3000));
    expect(c.event).toBe("regressed");
    expect(c.issue).toMatchObject({ status: "open", count: 3, resolvedAt: null });

    expect(await getIssue(db, other, a.issue.id)).toBeNull();
    expect((await listIssueTraces(db, a.issue.id)).map((t) => t.traceId)).toEqual([
      "trace-c",
      "trace-b",
      "trace-a",
    ]);
    expect(await issuesForTrace(db, pid, "trace-b")).toMatchObject([
      { id: a.issue.id, spanId: "t9" },
    ]);
    expect(await issuesForTrace(db, other, "trace-b")).toEqual([]);
    const days = await issueDailyCounts(db, a.issue.id, 14, at(60_000));
    expect(days).toHaveLength(14);
    expect(days.at(-1)).toEqual({ day: "2026-12-02", n: 3 });
    const many = await issueDailyCountsMany(db, [a.issue.id, crypto.randomUUID()], 14, at(60_000));
    expect(many.get(a.issue.id)?.at(-1)).toEqual({ day: "2026-12-02", n: 3 });
    expect(many.size).toBe(2);
    expect([...many.values()][1]?.every((d) => d.n === 0)).toBe(true);
  });
});
