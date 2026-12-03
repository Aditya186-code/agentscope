import { afterEach, describe, expect, it, vi } from "vitest";
import { sendFeedback } from "./feedback.ts";

afterEach(() => vi.unstubAllGlobals());

describe("sendFeedback", () => {
  it("posts to /v1/feedback with the key and resolves true on 202", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 202 }));
    vi.stubGlobal("fetch", fetch);
    const ok = await sendFeedback({
      endpoint: "https://ingest.example.com/",
      key: "as_live_k",
      traceId: "t1",
      score: "down",
      comment: "wrong order",
      userId: "u1",
    });
    expect(ok).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ingest.example.com/v1/feedback");
    expect(init.headers).toMatchObject({ authorization: "Bearer as_live_k" });
    expect(JSON.parse(init.body as string)).toEqual({
      traceId: "t1",
      score: "down",
      comment: "wrong order",
      userId: "u1",
    });
  });

  it("never throws: network errors and rejections resolve false", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    expect(await sendFeedback({ endpoint: "x", key: "k", traceId: "t", score: 1 })).toBe(false);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
    expect(await sendFeedback({ endpoint: "x", key: "k", traceId: "t", score: "up" })).toBe(false);
  });
});
