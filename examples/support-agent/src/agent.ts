import type { AgentScope } from "@agentscope/sdk";
import { wrapAnthropic } from "@agentscope/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { createMockClaude } from "./mock-claude.ts";
import { runTool, tools, toolTypes } from "./tools.ts";

export const MODEL = "claude-opus-5-5";
export const SYSTEM =
  "You are a customer-support agent for an outdoor gear store. Use the tools to look up orders and " +
  "check the refund policy before issuing any refund. Answer in two sentences or fewer.";

export const live = Boolean(process.env.ANTHROPIC_API_KEY);

/**
 * The support agent: a manual tool loop on the Messages API so every model call
 * and tool call is its own span. Calls Claude when ANTHROPIC_API_KEY is set,
 * otherwise a scripted mock.
 */
export function createAgent(scope: AgentScope, opts: { system?: string; tags?: string[] } = {}) {
  const claude = wrapAnthropic(live ? new Anthropic() : createMockClaude(), scope);
  const system = opts.system ?? SYSTEM;

  return async function answer(
    question: string,
    userId: string,
  ): Promise<{ reply: string; traceId: string }> {
    let traceId = "";
    const reply = await scope.trace(
      "support-agent",
      {
        input: { question },
        userId,
        sessionId: `session-${userId}`,
        tags: [live ? "live" : "mock", ...(opts.tags ?? [])],
      },
      async (span) => {
        traceId = span.traceId;
        const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
        for (let turn = 0; turn < 8; turn++) {
          const response = await claude.beta.messages.create({
            model: MODEL,
            max_tokens: 16000,
            system,
            tools,
            messages,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          });

          if (response.stop_reason === "refusal") return "Sorry, I can't help with that request.";
          messages.push({ role: "assistant", content: response.content });
          if (response.stop_reason === "pause_turn") continue;

          const calls = response.content.filter(
            (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
          );
          if (calls.length === 0) {
            return response.content
              .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
              .map((b) => b.text)
              .join("\n");
          }

          const results: Anthropic.Beta.BetaToolResultBlockParam[] = await Promise.all(
            calls.map(async (call) => {
              const input = call.input as Record<string, string>;
              try {
                const out = await scope.span(
                  call.name,
                  { type: toolTypes[call.name] ?? "tool", input },
                  () => runTool(call.name, input),
                );
                return {
                  type: "tool_result" as const,
                  tool_use_id: call.id,
                  content: JSON.stringify(out),
                };
              } catch (err) {
                return {
                  type: "tool_result" as const,
                  tool_use_id: call.id,
                  content: err instanceof Error ? err.message : String(err),
                  is_error: true,
                };
              }
            }),
          );
          messages.push({ role: "user", content: results });
        }
        throw new Error("agent did not finish within 8 turns");
      },
    );
    return { reply, traceId };
  };
}
