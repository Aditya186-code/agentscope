import { describe, expect, it } from "vitest";
import { IngestBatch, MAX_BATCH_SIZE } from "./index.ts";

const now = "2026-12-02T10:00:00.000Z";
const start = {
  type: "span-start",
  span: { id: "s1", traceId: "t1", name: "agent", type: "agent", startTime: now },
} as const;
const end = {
  type: "span-end",
  span: {
    id: "s1",
    traceId: "t1",
    endTime: now,
    usage: { promptTokens: 10, completionTokens: 5 },
  },
} as const;

describe("IngestBatch", () => {
  it("accepts a valid start/end pair and applies defaults", () => {
    const parsed = IngestBatch.parse({ batch: [start, end] });
    const [s, e] = parsed.batch;
    expect(s?.type === "span-start" && s.span.parentId).toBeNull();
    expect(s?.type === "span-start" && s.span.tags).toEqual([]);
    expect(e?.type === "span-end" && e.span.status).toBe("ok");
    expect(e?.type === "span-end" && e.span.usage?.cacheReadTokens).toBe(0);
  });

  it("rejects an empty batch", () => {
    expect(IngestBatch.safeParse({ batch: [] }).success).toBe(false);
  });

  it("rejects batches over the size limit", () => {
    const batch = Array.from({ length: MAX_BATCH_SIZE + 1 }, () => start);
    expect(IngestBatch.safeParse({ batch }).success).toBe(false);
  });

  it("rejects unknown event types and bad timestamps", () => {
    expect(IngestBatch.safeParse({ batch: [{ type: "nope", span: {} }] }).success).toBe(false);
    const bad = { ...start, span: { ...start.span, startTime: "yesterday" } };
    expect(IngestBatch.safeParse({ batch: [bad] }).success).toBe(false);
  });

  it("rejects negative token counts", () => {
    const bad = { ...end, span: { ...end.span, usage: { promptTokens: -1 } } };
    expect(IngestBatch.safeParse({ batch: [bad] }).success).toBe(false);
  });
});
