import { describe, expect, it } from "vitest";
import { frustration, messageText, similar } from "./sessions";

describe("messageText", () => {
  it("pulls the human text out of common shapes", () => {
    expect(messageText("hi")).toBe("hi");
    expect(messageText({ message: "where is my order?" })).toBe("where is my order?");
    expect(messageText('{"question":"refund?"}')).toBe("refund?");
    expect(
      messageText({
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
      }),
    ).toBe("a\nb");
    expect(messageText({ a: 1, b: 2 })).toBe('{"a":1,"b":2}');
    expect(messageText(null)).toBe("");
  });
});

describe("frustration", () => {
  it("flags pushback and repeated questions", () => {
    expect(frustration("No, that's not what I asked")).toBe("pushback");
    expect(frustration("It still doesn't work")).toBe("pushback");
    expect(frustration("where is my order 4471", "Where is my order 4471?")).toBe("asked again");
    expect(frustration("thanks, and can you refund it?", "where is my order")).toBeNull();
    expect(frustration("Nobody knows")).toBeNull();
  });
  it("similarity is symmetric and bounded", () => {
    expect(similar("a b c", "a b c")).toBe(1);
    expect(similar("a b", "c d")).toBe(0);
  });
});
