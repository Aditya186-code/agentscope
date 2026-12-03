import { describe, expect, it } from "vitest";
import { activeFilterCount, parseFilters, tracesHref } from "./filters";

const NOW = Date.parse("2026-12-02T12:00:00Z");

describe("parseFilters", () => {
  it("maps URL params to database filters", () => {
    const { url, db } = parseFilters(
      {
        q: " refund ",
        status: "error",
        model: "claude-opus-5-5",
        user: "u1",
        session: "s1",
        range: "1h",
        cost: "0.05",
        dur: "2",
      },
      NOW,
    );
    expect(url).toEqual({
      q: "refund",
      status: "error",
      model: "claude-opus-5-5",
      user: "u1",
      session: "s1",
      range: "1h",
      cost: "0.05",
      dur: "2",
    });
    expect(db).toEqual({
      q: "refund",
      status: "error",
      model: "claude-opus-5-5",
      userId: "u1",
      sessionId: "s1",
      since: new Date("2026-12-02T11:00:00Z"),
      minCostUsd: 0.05,
      minDurationMs: 2000,
    });
  });

  it("drops invalid values instead of failing", () => {
    const { url, db } = parseFilters(
      { status: "maybe", range: "1y", cost: "-1", dur: "abc", q: "   " },
      NOW,
    );
    expect(url).toEqual({});
    expect(db).toEqual({});
  });

  it("takes the first value of repeated params and caps length", () => {
    const { url } = parseFilters({ tag: ["a", "b"], name: "x".repeat(500) }, NOW);
    expect(url.tag).toBe("a");
    expect(url.name).toHaveLength(200);
  });
});

describe("tracesHref", () => {
  it("round-trips filters and adds the cursor", () => {
    expect(tracesHref({ status: "error", q: "a b" }, "c1")).toBe(
      "/traces?q=a+b&status=error&cursor=c1",
    );
    expect(tracesHref({})).toBe("/traces");
  });

  it("counts active filters", () => {
    expect(activeFilterCount({ q: "x", status: "ok" })).toBe(2);
  });
});
