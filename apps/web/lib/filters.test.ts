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

  it("accepts a component filter only in kind:name form", () => {
    expect(parseFilters({ component: "mcp:github" }).db.component).toBe("mcp:github");
    expect(parseFilters({ component: "github" }).db.component).toBeUndefined();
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

describe("chart window (from/to)", () => {
  it("sets since/until, wins over range, and drops invalid windows", () => {
    const f = parseFilters({ from: "1000", to: "61000", range: "24h" });
    expect(f.url).toEqual({ from: "1000", to: "61000" });
    expect(f.db.since?.getTime()).toBe(1000);
    expect(f.db.until?.getTime()).toBe(61000);
    expect(parseFilters({ from: "5000", to: "1000" }).url).toEqual({});
    expect(tracesHref({ status: "error", from: "1", to: "2" })).toBe(
      "/traces?status=error&from=1&to=2",
    );
  });
});
