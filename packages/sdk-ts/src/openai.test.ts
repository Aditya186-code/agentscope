import { describe, expect, it } from "vitest";
import { AgentScope } from "./client.ts";
import { openaiUsage, wrapOpenAI } from "./openai.ts";

function scopeWithSink() {
  const events: { type: string; span: Record<string, unknown> }[] = [];
  const scope = new AgentScope({
    apiKey: "as_live_test",
    fetch: async (_u, init) => {
      events.push(...JSON.parse(String(init?.body)).batch);
      return new Response(null, { status: 202 });
    },
  });
  return { scope, events };
}

const fakeOpenAI = () => ({
  chat: {
    completions: {
      create: async (p: { model: string; messages?: unknown[] }) => {
        if (p.model === "bad") throw new Error("401 invalid key");
        return {
          model: "gpt-5-2025-08-07",
          choices: [{ message: { role: "assistant", content: "hi" }, finish_reason: "length" }],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 30,
            prompt_tokens_details: { cached_tokens: 100 },
          },
        };
      },
    },
  },
  responses: {
    create: async (_p: { model: string; input: string }) => ({
      model: "gpt-4.1",
      output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
      status: "completed",
      usage: { input_tokens: 50, output_tokens: 5 },
    }),
  },
  models: { list: async () => [] },
});

describe("wrapOpenAI", () => {
  it("records chat and responses calls as llm spans with split cached tokens", async () => {
    const { scope, events } = scopeWithSink();
    const client = wrapOpenAI(fakeOpenAI(), scope);
    await scope.trace("agent", async () => {
      await client.chat.completions.create({ model: "gpt-5", messages: [] });
      await client.responses.create({ model: "gpt-4.1", input: "x" });
      await expect(client.chat.completions.create({ model: "bad" })).rejects.toThrow("401");
    });
    await client.models.list();
    await scope.flush();
    const starts = events.filter((e) => e.type === "span-start").map((e) => e.span);
    const ends = events.filter((e) => e.type === "span-end").map((e) => e.span);
    const chat = starts.find((s) => s.name === "openai.chat.completions.create");
    expect(chat).toMatchObject({ type: "llm", provider: "openai", model: "gpt-5" });
    expect(chat?.parentId).toBe(starts.find((s) => s.name === "agent")?.id);
    expect(ends.find((e) => e.id === chat?.id)).toMatchObject({
      model: "gpt-5-2025-08-07",
      usage: { promptTokens: 20, completionTokens: 30, cacheReadTokens: 100 },
      output: { finish_reason: "length" },
    });
    const resp = starts.find((s) => s.name === "openai.responses.create");
    expect(ends.find((e) => e.id === resp?.id)).toMatchObject({
      usage: { promptTokens: 50, completionTokens: 5 },
    });
    expect(ends.filter((e) => e.status === "error")).toHaveLength(1);
  });

  it("maps usage from both APIs", () => {
    expect(
      openaiUsage({
        input_tokens: 10,
        output_tokens: 2,
        input_tokens_details: { cached_tokens: 4 },
      }),
    ).toEqual({
      promptTokens: 6,
      completionTokens: 2,
      cacheReadTokens: 4,
      cacheWriteTokens: 0,
    });
    expect(openaiUsage(undefined).promptTokens).toBe(0);
  });
});
