import type Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";

/**
 * Scripted stand-ins used when ANTHROPIC_API_KEY / OPENAI_API_KEY aren't set, so you can
 * click through the app (and see real traces) before adding keys. Add the keys to .env
 * and restart to use the real models.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function mockClaude(): Anthropic {
  const create = async (params: Anthropic.MessageCreateParams) => {
    await sleep(300 + Math.random() * 500);
    const msgs = params.messages;
    // The current turn starts at the last plain-text user message.
    let start = msgs.length - 1;
    while (start > 0 && typeof msgs[start]?.content !== "string") start--;
    const question = String(msgs[start]?.content ?? "");
    const results = msgs
      .slice(start + 1)
      .filter((m) => m.role === "user" && Array.isArray(m.content))
      .flatMap((m) => m.content as Anthropic.ToolResultBlockParam[]);
    const order = question.match(/\b\d{4}\b/)?.[0];

    let tool: { name: string; input: Record<string, string> } | undefined;
    if (results.length === 0) {
      if (order && /return|refund|send (it )?back/i.test(question))
        tool = { name: "start_return", input: { order_id: order, reason: "customer request" } };
      else if (order) tool = { name: "get_order", input: { order_id: order } };
      else if (/compare|which|recommend|best|trip|should i/i.test(question))
        tool = { name: "ask_gear_expert", input: { question } };
      else {
        const word = question.toLowerCase().match(/tent|bag|pack|stove|boot|winter|down/)?.[0];
        tool = { name: "search_products", input: { query: word ?? "tent" } };
      }
    }
    const last = results.at(-1);
    const text = last
      ? last.is_error
        ? `Sorry, I couldn't do that: ${String(last.content)}.`
        : `Here's what I found: ${String(last.content).slice(0, 300)}`
      : "";
    const inputTokens = 1200 + msgs.length * 300;
    return {
      id: `msg_mock_${Date.now()}`,
      type: "message",
      role: "assistant",
      model: params.model,
      content: tool
        ? [
            {
              type: "tool_use",
              id: `toolu_${Math.random().toString(36).slice(2, 10)}`,
              name: tool.name,
              input: tool.input,
            },
          ]
        : [{ type: "text", text }],
      stop_reason: tool ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: {
        input_tokens: inputTokens,
        output_tokens: tool ? 60 : 90,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    };
  };
  return { messages: { create } } as unknown as Anthropic;
}

export function mockOpenAI(): OpenAI {
  const create = async (params: { model: string }) => {
    await sleep(400 + Math.random() * 400);
    return {
      id: `chatcmpl_mock_${Date.now()}`,
      object: "chat.completion",
      model: params.model,
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            content:
              "For a 3-season backpacking trip, take the Ridgeline 2P Tent ($289, 1.9 kg) and the Summit 0°C Down Bag ($329, 0.9 kg). Below freezing, step up to the Alpine -10°C bag ($479).",
          },
        },
      ],
      usage: { prompt_tokens: 900, completion_tokens: 70, total_tokens: 970 },
    };
  };
  return { chat: { completions: { create } } } as unknown as OpenAI;
}
