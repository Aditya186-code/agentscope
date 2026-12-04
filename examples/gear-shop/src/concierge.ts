import { type AgentScope, BudgetExceededError, wrapAnthropic } from "@agentscope/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { getOrder, searchProducts, startReturn, tools } from "./catalog.ts";
import type { A2AMessage } from "./expert.ts";
import { mockClaude } from "./mock.ts";

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5";
export const claudeLive = Boolean(process.env.ANTHROPIC_API_KEY);

export const SYSTEM =
  process.env.SHOP_SYSTEM_PROMPT ??
  "You are the store assistant for Trailhead Gear, an outdoor gear shop. Use the tools for facts: " +
    "search_products for the catalog, get_order and start_return for orders, ask_gear_expert for " +
    "advice on choosing or comparing gear. Never promise a return the tool refused. Be friendly and brief " +
    "(at most three sentences).";

/**
 * The concierge: Claude with tools, in a manual loop so every model call and tool call is
 * its own span. Conversations are kept per session, so a chat is a multi-turn session in
 * AgentScope. `sendToExpert` delivers an A2A message to the gear expert (HTTP in the app,
 * in-process in evals) and returns its reply.
 */
export function createConcierge(
  scope: AgentScope,
  sendToExpert: (message: A2AMessage) => Promise<A2AMessage>,
) {
  const claude = wrapAnthropic(claudeLive ? new Anthropic() : mockClaude(), scope);
  const history = new Map<string, Anthropic.MessageParam[]>();

  async function askExpert(question: string): Promise<string> {
    const message: A2AMessage = {
      role: "user",
      parts: [{ kind: "text", text: question }],
      metadata: scope.inject({}), // carries this trace to the other agent
    };
    const reply = await sendToExpert(message);
    return reply.parts.map((p) => p.text).join("\n");
  }

  async function runTool(name: string, input: Record<string, string>): Promise<unknown> {
    switch (name) {
      case "search_products":
        return searchProducts(input.query ?? "");
      case "get_order":
        return getOrder(input.order_id ?? "");
      case "start_return":
        return startReturn(input.order_id ?? "", input.reason ?? "");
      case "ask_gear_expert":
        return { answer: await askExpert(input.question ?? "") };
      default:
        throw new Error(`unknown tool ${name}`);
    }
  }

  return {
    reset: (sessionId: string) => history.delete(sessionId),
    async chat(message: string, sessionId: string, userId: string) {
      const messages = history.get(sessionId) ?? [];
      const turn: Anthropic.MessageParam[] = [{ role: "user", content: message }];
      let traceId = "";
      const reply = await scope
        .trace(
          "store-assistant",
          {
            input: { message },
            sessionId,
            userId,
            tags: [claudeLive ? "live" : "mock"],
            // Stops a runaway loop before it burns money (see docs/guide/sdk.md).
            budget: { maxCostUsd: 0.5, maxLlmCalls: 8 },
          },
          async (span) => {
            traceId = span.traceId;
            for (;;) {
              const response = await claude.messages.create({
                model: CLAUDE_MODEL,
                max_tokens: 16000,
                thinking: { type: "adaptive" },
                system: SYSTEM,
                tools,
                messages: [...messages, ...turn],
              });
              turn.push({ role: "assistant", content: response.content });
              if (response.stop_reason === "refusal") return "Sorry, I can't help with that.";
              const calls = response.content.filter(
                (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
              );
              if (calls.length === 0)
                return response.content
                  .filter((b): b is Anthropic.TextBlock => b.type === "text")
                  .map((b) => b.text)
                  .join("\n");
              const results = await Promise.all(
                calls.map(async (call): Promise<Anthropic.ToolResultBlockParam> => {
                  const input = call.input as Record<string, string>;
                  try {
                    const out = await scope.span(call.name, { type: "tool", input }, () =>
                      runTool(call.name, input),
                    );
                    return {
                      type: "tool_result",
                      tool_use_id: call.id,
                      content: JSON.stringify(out),
                    };
                  } catch (err) {
                    const text = err instanceof Error ? err.message : String(err);
                    return {
                      type: "tool_result",
                      tool_use_id: call.id,
                      content: text,
                      is_error: true,
                    };
                  }
                }),
              );
              turn.push({ role: "user", content: results });
            }
          },
        )
        .catch((err) => {
          if (err instanceof BudgetExceededError)
            return "Sorry, that took too long. Please try again.";
          throw err;
        });
      history.set(sessionId, [...messages, ...turn]);
      return { reply, traceId };
    },
  };
}
