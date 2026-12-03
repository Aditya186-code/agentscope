import { describe, expect, it } from "vitest";
import { tally, verdictOf } from "./batch-replay";

describe("verdictOf", () => {
  const ok = { originalFailed: false, originalFinal: "It ships Friday." };
  it("classifies finished replays against the original", () => {
    expect(verdictOf({ ...ok, outcome: null }).verdict).toBe("pending");
    expect(
      verdictOf({ ...ok, outcome: { status: "completed", output: " it ships   friday. " } })
        .verdict,
    ).toBe("same");
    expect(verdictOf({ ...ok, outcome: { status: "completed", output: "Friday!" } }).verdict).toBe(
      "changed",
    );
    expect(
      verdictOf({
        originalFailed: true,
        originalFinal: "",
        outcome: { status: "completed", output: "x" },
      }).verdict,
    ).toBe("fixed");
    expect(verdictOf({ ...ok, outcome: { status: "max_turns", reason: "10 turns" } })).toEqual({
      verdict: "broke",
      detail: "10 turns",
    });
    expect(
      verdictOf({ ...ok, outcome: { status: "diverged", reason: "new tool call" } }).verdict,
    ).toBe("diverged");
    expect(
      verdictOf({
        ...ok,
        outcome: { status: "error", reason: "Add an Anthropic API key for this project" },
      }).verdict,
    ).toBe("error");
    expect(verdictOf({ ...ok, outcome: { status: "error", reason: "529 overloaded" } })).toEqual({
      verdict: "error",
      detail: "529 overloaded",
    });
  });
  it("tallies in display order", () => {
    expect(tally(["same", "fixed", "pending", "fixed"])).toEqual([
      { verdict: "fixed", count: 2 },
      { verdict: "same", count: 1 },
      { verdict: "pending", count: 1 },
    ]);
  });
});
