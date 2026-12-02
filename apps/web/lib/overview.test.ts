import { describe, expect, it } from "vitest";
import { errorRate, parseOverviewRange } from "./overview";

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
