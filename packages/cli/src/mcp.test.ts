import { describe, expect, it, vi } from "vitest";
import { handleMessage, type Json, readFetch, renderTree } from "./mcp.ts";

const span = (id: string, parentId: string | null, o: Record<string, unknown> = {}) => ({
  id,
  parentId,
  name: id,
  type: "tool",
  status: "ok",
  errorMessage: null,
  model: null,
  startTime: "2026-12-03T00:00:00.000Z",
  endTime: "2026-12-03T00:00:00.250Z",
  costUsd: null,
  ...o,
});

describe("mcp", () => {
  it("initializes, lists tools, ignores notifications", async () => {
    const get = vi.fn();
    const init = await handleMessage(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      get,
    );
    expect(init).toMatchObject({
      id: 1,
      result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
    });
    expect(
      await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, get),
    ).toBeNull();
    const list = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, get)) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      "list_issues",
      "get_issue",
      "list_traces",
      "get_trace",
      "get_span",
      "list_sessions",
      "list_fixes",
      "get_fix",
    ]);
    expect(await handleMessage({ jsonrpc: "2.0", id: 3, method: "nope" }, get)).toMatchObject({
      error: { code: -32601 },
    });
  });

  it("calls the read API and renders compact text", async () => {
    const get = vi.fn(async (path: string) => {
      if (path.startsWith("/api/v1/traces/t1"))
        return {
          spans: [
            span("root", null, { type: "agent" }),
            span("llm", "root", { type: "llm", model: "claude-opus-5-5", costUsd: "0.01" }),
            span("tool", "root", {
              status: "error",
              errorMessage: "boom",
              startTime: "2026-12-03T00:00:01.000Z",
              endTime: null,
            }),
          ],
          issues: [{ id: "i1", title: "tool failed" }],
          scores: [],
        };
      return { traces: [], nextCursor: null };
    });
    const r = (await handleMessage(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_trace", arguments: { traceId: "t1" } },
      },
      get,
    )) as { result: { content: { text: string }[] } };
    expect(r.result.content[0]?.text).toBe(
      "- [root] agent root · 250ms\n  - [llm] llm llm · claude-opus-5-5 · 250ms · $0.0100\n  - [tool] tool tool · running · ERROR: boom\n\nIssues:\n- i1 tool failed",
    );
    await handleMessage(
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "list_traces", arguments: { status: "error" } },
      },
      get,
    );
    expect(get).toHaveBeenLastCalledWith("/api/v1/traces?limit=20&status=error");
  });

  it("lists fixes compactly and fetches one", async () => {
    const get = vi.fn(async (path: string) =>
      path.startsWith("/api/v1/fixes/")
        ? { id: "f1", systemPromptDiff: "- old\n+ new" }
        : {
            fixes: [
              {
                id: "f1",
                state: "proposed",
                issueTitle: "Order lookup fails",
                agent: "support",
                changes: ["system prompt", "model"],
                fixed: 4,
                broke: 0,
                total: 5,
              },
            ],
          },
    );
    const call = (name: string, args: Json) =>
      handleMessage(
        { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name, arguments: args } },
        get,
      ) as Promise<{ result: { content: { text: string }[] } }>;
    const list = await call("list_fixes", { state: "proposed" });
    expect(get).toHaveBeenLastCalledWith("/api/v1/fixes?state=proposed");
    expect(list.result.content[0]?.text).toBe(
      "- f1 [proposed] Order lookup fails · agent support · changes system prompt + model · fixed 4/5, broke 0",
    );
    const one = await call("get_fix", { id: "f1" });
    expect(get).toHaveBeenLastCalledWith("/api/v1/fixes/f1");
    expect(JSON.parse(one.result.content[0]?.text ?? "")).toMatchObject({ id: "f1" });
  });

  it("reports tool errors as isError results", async () => {
    const get = readFetch(
      "http://x",
      "k",
      (async () => new Response("", { status: 401 })) as typeof fetch,
    );
    const r = await handleMessage(
      { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "list_issues" } },
      get,
    );
    expect(r).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringContaining("read-only key") }] },
    });
  });

  it("renderTree handles orphans", () => {
    expect(renderTree([span("a", "missing")])).toBe("- [a] tool a · 250ms");
  });
});
