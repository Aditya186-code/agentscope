import { describe, expect, it } from "vitest";
import { systemText, toolNames } from "./prompts";

describe("prompt helpers", () => {
  it("reads system text and tool names from common shapes", () => {
    expect(systemText({ system: [{ type: "text", text: "A" }], messages: [] })).toBe("A");
    expect(
      systemText({
        messages: [
          { role: "developer", content: "B" },
          { role: "user", content: "x" },
        ],
      }),
    ).toBe("B");
    expect(systemText({ instructions: "C" })).toBe("C");
    expect(systemText("x")).toBe("");
    expect(
      toolNames({ tools: [{ name: "a" }, { type: "function", function: { name: "b" } }] }),
    ).toEqual(["a", "b"]);
  });
});
