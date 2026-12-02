/**
 * Eval entry for `agentscope eval run`: runs the support agent on one dataset
 * item and returns its answer. The CLI scores it with the scorers below.
 *
 *   pnpm agentscope eval run --dataset refunds --entry examples/support-agent/evals/agent.eval.ts
 *   SUPPORT_SYSTEM_PROMPT="Be empathetic…" pnpm agentscope eval run … --name "prompt v2"
 */
import type { ScorerConfig } from "@agentscope/schema";
import { AgentScope, redactKeys } from "@agentscope/sdk";
import { createAgent, SYSTEM } from "../src/agent.ts";

const answer = createAgent(new AgentScope({ redact: redactKeys() }), {
  system: process.env.SUPPORT_SYSTEM_PROMPT ?? SYSTEM,
});

export const scorers: ScorerConfig[] = [
  { type: "contains", name: "mentions expected", ignoreCase: true },
  {
    type: "llm_judge",
    name: "support quality",
    rubric:
      "The answer resolves the customer's question accurately, never promises a refund the policy " +
      "doesn't allow, is polite, and is at most two sentences.",
  },
];

export default async function task(input: unknown) {
  const question =
    typeof input === "string" ? input : String((input as { question?: string }).question ?? "");
  return (await answer(question, "eval")).reply;
}
