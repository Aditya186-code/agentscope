import { describe, expect, it } from "vitest";
import { promptSignature, promptVersion } from "./prompt-version.ts";

describe("promptVersion", () => {
  const anthropic = {
    model: "claude-opus-5-5",
    system: "Be brief.",
    tools: [{ name: "lookup", description: "Find order", input_schema: { type: "object" } }],
    messages: [{ role: "user", content: "hi" }],
  };

  it("ignores the conversation, tracks system + tools", () => {
    const v = promptVersion(anthropic);
    expect(v).toMatch(/^[0-9a-f]{8}$/);
    expect(promptVersion({ ...anthropic, messages: [{ role: "user", content: "other" }] })).toBe(v);
    expect(promptVersion({ ...anthropic, model: "claude-haiku-5-5" })).toBe(v);
    expect(promptVersion({ ...anthropic, system: "Be very brief." })).not.toBe(v);
    expect(promptVersion({ ...anthropic, tools: [] })).not.toBe(v);
  });

  it("treats system blocks like the same text", () => {
    expect(promptVersion({ ...anthropic, system: [{ type: "text", text: "Be brief." }] })).toBe(
      promptVersion(anthropic),
    );
  });

  it("reads OpenAI chat and Responses shapes", () => {
    const chat = {
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "hi" },
      ],
      tools: [
        {
          type: "function",
          function: { name: "lookup", description: "Find order", parameters: { type: "object" } },
        },
      ],
    };
    expect(promptVersion(chat)).toBe(promptVersion(anthropic));
    expect(promptSignature({ instructions: "Be brief.", input: "hi" })).toBe(
      promptSignature({ system: "Be brief." }),
    );
  });

  it("is null without a system prompt or tools", () => {
    expect(promptVersion({ messages: [{ role: "user", content: "hi" }] })).toBeNull();
    expect(promptVersion("just text")).toBeNull();
    expect(promptVersion(null)).toBeNull();
  });
});
