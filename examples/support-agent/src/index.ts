/**
 * Example: a customer-support agent on Claude, traced with AgentScope.
 *
 *   pnpm example            # runs the sample questions
 *   pnpm example "Can I get a refund for order 4471?"
 *
 * With ANTHROPIC_API_KEY set it calls Claude; otherwise it uses a scripted mock.
 * The agent itself lives in agent.ts (eval.ts runs it over a dataset).
 */

import { AgentScope, redactKeys } from "@agentscope/sdk";
import { createAgent, live, MODEL } from "./agent.ts";

// Reads AGENTSCOPE_API_KEY / AGENTSCOPE_ENDPOINT. Passwords, tokens and API keys
// in any input/output are masked before they leave this process.
const scope = new AgentScope({ redact: redactKeys() });
const answer = createAgent(scope);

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
    const { reply } = await answer(q, `user-${100 + i}`);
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
