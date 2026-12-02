import type { IngestEvent } from "@agentscope/schema";
import { describe, expect, it } from "vitest";
import { MAX_PAYLOAD_CHARS, mergeEvents, truncatePayload } from "./merge.ts";

const P = "project-1";
const start = (id: string, extra: object = {}): IngestEvent => ({
  type: "span-start",
  span: {
    id,
    traceId: "t1",
    parentId: null,
    name: id,
    type: "llm",
    startTime: "2026-12-02T10:00:00.000Z",
    tags: [],
    attributes: {},
    ...extra,
  },
});
const end = (id: string, extra: object = {}): IngestEvent => ({
  type: "span-end",
  span: { id, traceId: "t1", endTime: "2026-12-02T10:00:01.000Z", status: "ok", ...extra },
});

describe("mergeEvents", () => {
  it("merges start + end for the same span into one row", () => {
    const rows = mergeEvents(P, [start("a", { model: "claude" }), end("a", { output: "hi" })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId: P,
      id: "a",
      name: "a",
      model: "claude",
      output: "hi",
    });
    expect(rows[0]?.endTime?.toISOString()).toBe("2026-12-02T10:00:01.000Z");
  });

  it("does not let missing end fields erase start fields", () => {
    const [row] = mergeEvents(P, [start("a", { model: "claude" }), end("a")]);
    expect(row?.model).toBe("claude");
  });

  it("keeps one row per span id", () => {
    const rows = mergeEvents(P, [start("a"), start("b"), end("b"), end("a")]);
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("handles an end without a start", () => {
    const [row] = mergeEvents(P, [end("x", { usage: { promptTokens: 3, completionTokens: 1 } })]);
    expect(row).toMatchObject({ id: "x", traceId: "t1", promptTokens: 3, completionTokens: 1 });
    expect(row?.name).toBeUndefined();
  });
});

describe("truncatePayload", () => {
  it("leaves small payloads alone", () => {
    expect(truncatePayload({ a: 1 })).toEqual({ a: 1 });
    expect(truncatePayload(undefined)).toBeUndefined();
  });

  it("replaces oversized payloads with a preview", () => {
    const big = "x".repeat(MAX_PAYLOAD_CHARS + 10);
    expect(truncatePayload(big)).toMatchObject({ _truncated: true });
  });
});

describe("cost", () => {
  it("computes cost when model and usage are both present", () => {
    const [row] = mergeEvents(P, [
      start("a", { model: "claude-opus-5-5" }),
      end("a", {
        usage: {
          promptTokens: 1000,
          completionTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      }),
    ]);
    expect(row?.costUsd).toBe("0.00600000"); // 1000*$4 + 100*$20 per 1M
  });

  it("uses the model from the end event", () => {
    const [row] = mergeEvents(P, [
      end("a", {
        model: "claude-sonnet-5-5",
        usage: { promptTokens: 1000, completionTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }),
    ]);
    expect(row?.costUsd).toBe("0.00200000");
  });

  it("leaves cost empty for unknown models or no usage", () => {
    expect(
      mergeEvents(P, [
        end("a", {
          model: "mystery",
          usage: { promptTokens: 5, completionTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        }),
      ])[0]?.costUsd,
    ).toBeUndefined();
    expect(
      mergeEvents(P, [start("a", { model: "claude-opus-5-5" }), end("a")])[0]?.costUsd,
    ).toBeUndefined();
  });
});
