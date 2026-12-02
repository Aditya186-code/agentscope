import type { DetectSpan, Issue } from "@agentscope/db";
import { describe, expect, it } from "vitest";
import { issueAlertText, scanDueTraces, traceIdsOf } from "./issues.ts";

const now = new Date("2026-12-02T10:00:00Z");
const rootSpan = (o: Partial<DetectSpan> = {}): DetectSpan => ({
  id: "root",
  parentId: null,
  name: "agent",
  type: "agent",
  status: "ok",
  errorMessage: null,
  startTime: new Date(now.getTime() - 60_000),
  endTime: new Date(now.getTime() - 1_000),
  input: null,
  output: null,
  costUsd: null,
  ...o,
});
const tool = (i: number): DetectSpan => ({
  ...rootSpan(),
  id: `t${i}`,
  parentId: "root",
  name: "search",
  type: "tool",
  input: { q: "same" },
});

function harness(traces: Record<string, DetectSpan[]>, events: ("new" | "regressed" | null)[]) {
  const notified: string[] = [];
  const requeued: [string, number][] = [];
  let i = 0;
  return {
    notified,
    requeued,
    deps: {
      due: async () => Object.keys(traces).map((traceId) => ({ projectId: "p", traceId })),
      load: async (_p: string, t: string) => traces[t] ?? [],
      record: async () => ({
        issue: { id: `i${i}`, title: "x" } as Issue,
        event: events[i++] ?? null,
      }),
      requeue: async (_p: string, t: string, at: number) => void requeued.push([t, at]),
      notify: async (_p: string, issue: Issue, e: string) => void notified.push(`${issue.id}:${e}`),
      now: () => now,
    },
  };
}

describe("scanDueTraces", () => {
  it("records detections and notifies only new/regressed issues", async () => {
    const h = harness(
      {
        loop: [rootSpan(), tool(1), tool(2), tool(3)],
        clean: [rootSpan()],
        empty: [],
      },
      ["new"],
    );
    expect(await scanDueTraces(h.deps)).toEqual({ scanned: 2, detected: 1 });
    expect(h.notified).toEqual(["i0:new"]);
  });

  it("re-scans an unfinished run when it would count as stuck", async () => {
    const start = new Date(now.getTime() - 60_000);
    const h = harness({ running: [rootSpan({ endTime: null, startTime: start })] }, []);
    await scanDueTraces(h.deps);
    expect(h.requeued).toEqual([["running", start.getTime() + 10 * 60_000 + 5_000]]);
  });

  it("dedupes trace ids in a batch", () => {
    expect(
      traceIdsOf([
        { span: { traceId: "a" } },
        { span: { traceId: "b" } },
        { span: { traceId: "a" } },
      ]),
    ).toEqual(["a", "b"]);
  });

  it("alert text names the issue and links to it", () => {
    const text = issueAlertText({
      issue: {
        id: "i1",
        kind: "tool_loop",
        title: "search called 4× with the same arguments",
        agent: "support",
        count: 1,
      },
      event: "new",
      project: "acme",
      appUrl: "https://app.example/",
    });
    expect(text).toContain("🆕 New issue in acme: search called 4×");
    expect(text).toContain("Tool loop · support");
    expect(text).toContain("https://app.example/issues/i1");
  });
});
