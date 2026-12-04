import { describe, expect, it } from "vitest";
import { fillDaily, fmtSpan, parseCodingRange, pctChange, setupTips } from "./coding";

describe("coding helpers", () => {
  it("fills days oldest first", () => {
    const now = Date.parse("2026-12-04T15:00:00Z");
    expect(fillDaily([{ key: "2026-12-03", costUsd: 1.5, prompts: 3 }], 3, now)).toEqual([
      { day: "2026-12-02", costUsd: 0, prompts: 0 },
      { day: "2026-12-03", costUsd: 1.5, prompts: 3 },
      { day: "2026-12-04", costUsd: 0, prompts: 0 },
    ]);
  });

  it("formats long spans and changes", () => {
    expect(fmtSpan(45_000)).toBe("45 s");
    expect(fmtSpan(12 * 60_000)).toBe("12 min");
    expect(fmtSpan(185 * 60_000)).toBe("3 h 05 min");
    expect(pctChange(12, 10)).toBe("+20%");
    expect(pctChange(8, 10)).toBe("−20%");
    expect(pctChange(10, 10)).toBe("±0%");
    expect(pctChange(5, 0)).toBeNull();
    expect(parseCodingRange("30d")).toBe("30d");
    expect(parseCodingRange("x")).toBe("7d");
  });

  it("suggests setup from what is missing", () => {
    expect(setupTips({ users: ["a@b.c"], repos: 2, unnamed: false })).toEqual([]);
    expect(setupTips({ users: ["4f2a…"], repos: 0, unnamed: true }).map((t) => t.id)).toEqual([
      "email",
      "repo",
      "names",
    ]);
    expect(setupTips({ users: [], repos: 1, unnamed: false })).toEqual([]);
  });
});
