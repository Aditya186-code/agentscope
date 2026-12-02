/**
 * Example: a customer-support agent on Claude, traced with AgentScope.
 * Uses a manual tool loop on the Messages API so every model call and tool call
 * is visible as its own span.
 *
 *   pnpm example            # runs the sample questions
 *   pnpm example "Can I get a refund for order 4471?"
 *
 * With ANTHROPIC_API_KEY set it calls Claude; otherwise it uses a scripted mock.
 */

import { AgentScope, redactKeys, wrapAnthropic } from "@agentscope/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { createMockClaude } from "./mock-claude.ts";
import { runTool, tools, toolTypes } from "./tools.ts";

const MODEL = "claude-opus-5-5";
const SYSTEM =
  "You are a customer-support agent for an outdoor gear store. Use the tools to look up orders and " +
  "check the refund policy before issuing any refund. Answer in two sentences or fewer.";

const live = Boolean(process.env.ANTHROPIC_API_KEY);
// Reads AGENTSCOPE_API_KEY / AGENTSCOPE_ENDPOINT. Passwords, tokens and API keys
// in any input/output are masked before they leave this process.
const scope = new AgentScope({ redact: redactKeys() });
const claude = wrapAnthropic(live ? new Anthropic() : createMockClaude(), scope);

async function answer(question: string, userId: string) {
  return scope.trace(
    "support-agent",
    { input: { question }, userId, sessionId: `session-${userId}`, tags: [live ? "live" : "mock"] },
    async () => {
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
      for (let turn = 0; turn < 8; turn++) {
        const response = await claude.beta.messages.create({
          model: MODEL,
          max_tokens: 16000,
          system: SYSTEM,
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
}

const QUESTIONS = [
  "Where is my order 6033?",
  "Can I get a refund for order 4471?",
  "I'd like my money back for order 5120 please.",
  "What's the status of order 9999?",
];

const questions = process.argv[2] ? [process.argv.slice(2).join(" ")] : QUESTIONS;
console.log(
  `mode: ${live ? `live (${MODEL})` : "mock Claude (set ANTHROPIC_API_KEY for real calls)"}\n`,
);

for (const [i, q] of questions.entries()) {
  try {
    const reply = await answer(q, `user-${100 + i}`);
    console.log(`Q: ${q}\nA: ${reply}\n`);
  } catch (err) {
    console.log(`Q: ${q}\n!! ${err instanceof Error ? err.message : err}\n`);
  }
}

await scope.flush();
console.log(
  scope.enabled
    ? `traces sent → open http://localhost:3000`
    : "tracing disabled (no AGENTSCOPE_API_KEY)",
);
