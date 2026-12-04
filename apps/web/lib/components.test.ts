import { describe, expect, it } from "vitest";
import { fillDays, fmtRate, parseKind, parseToolRange, splitComponent } from "./components";

describe("components helpers", () => {
  it("splits kind:name", () => {
    expect(splitComponent("mcp:github")).toEqual({ kind: "mcp", name: "github" });
    expect(splitComponent("tool:a:b")).toEqual({ kind: "tool", name: "a:b" });
    expect(splitComponent("weird")).toEqual({ kind: null, name: "weird" });
  });

  it("validates kind and range", () => {
    expect(parseKind("skill")).toBe("skill");
    expect(parseKind("x")).toBeUndefined();
    expect(parseToolRange("30d")).toBe("30d");
    expect(parseToolRange("2y")).toBe("7d");
  });

  it("fills missing days with zeros, oldest first", () => {
    const now = Date.parse("2026-12-04T15:00:00Z");
    const days = fillDays([{ day: "2026-12-03", calls: 4, errors: 1 }], 3, now);
    expect(days).toEqual([
      { day: "2026-12-02", calls: 0, errors: 0 },
      { day: "2026-12-03", calls: 4, errors: 1 },
      { day: "2026-12-04", calls: 0, errors: 0 },
    ]);
  });

  it("formats failure rates", () => {
    expect(fmtRate(0, 10)).toBe("0%");
    expect(fmtRate(1, 0)).toBe("0%");
    expect(fmtRate(1, 300)).toBe("<1%");
    expect(fmtRate(3, 10)).toBe("30%");
  });
});
