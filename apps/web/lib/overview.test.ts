import { describe, expect, it } from "vitest";
import {
  delta,
  deltaPts,
  errorRate,
  parseOverviewRange,
  pickBucket,
  previousWindow,
  resolveWindow,
} from "./overview";

describe("overview helpers", () => {
  it("parses ranges, defaulting to 24h", () => {
    expect(parseOverviewRange("7d")).toBe("7d");
    expect(parseOverviewRange("1y")).toBe("24h");
    expect(parseOverviewRange(undefined)).toBe("24h");
  });
  it("formats error rate", () => {
    expect(errorRate(0, 0)).toBe("—");
    expect(errorRate(1, 3)).toBe("33%");
    expect(errorRate(1, 40)).toBe("2.5%");
    expect(errorRate(0, 5)).toBe("0%");
  });
});

describe("home window + deltas", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  it("resolves presets and zoomed windows", () => {
    const w = resolveWindow({ range: "24h" }, now);
    expect(w.range).toBe("24h");
    expect(w.until.getTime() - w.since.getTime()).toBe(86_400_000);
    const z = resolveWindow({ from: String(now - 2 * 3600_000), to: String(now - 3600_000) }, now);
    expect(z.range).toBeNull();
    expect(z.bucketSeconds).toBe(60);
    expect(resolveWindow({ from: "1", to: "2" }, now).range).toBe("24h"); // too short → default
    expect(
      resolveWindow(
        { from: String(now - 3600_000), to: String(now + 3600_000) },
        now,
      ).until.getTime(),
    ).toBe(now);
  });
  it("picks a bucket giving at most ~72 points", () => {
    expect(pickBucket(3600_000)).toBe(60);
    expect(pickBucket(24 * 3600_000)).toBe(1800);
    expect(pickBucket(30 * 86_400_000)).toBe(12 * 3600);
  });
  it("shifts to the previous period", () => {
    const w = resolveWindow({ range: "1h" }, now);
    const p = previousWindow(w);
    expect(p.until.getTime()).toBe(w.since.getTime());
    expect(p.since.getTime()).toBe(now - 2 * 3600_000);
  });
  it("formats deltas with direction", () => {
    expect(delta(110, 100, "lower")).toEqual({ text: "+10%", good: false });
    expect(delta(90, 100, "lower")).toEqual({ text: "−10%", good: true });
    expect(delta(105, 100, "neutral")).toEqual({ text: "+5.0%" });
    expect(delta(5, 0, "lower")).toBeNull();
    expect(deltaPts(3.2, 1.1)).toEqual({ text: "+2.1 pts", good: false });
  });
});
