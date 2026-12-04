/**
 * Eval for the gear shop assistant:
 *
 *   1. Dashboard → Datasets → New dataset "shop" → Import examples/gear-shop/evals/shop.jsonl
 *   pnpm example:shop:eval --name "baseline"
 *   SHOP_SYSTEM_PROMPT="…" pnpm example:shop:eval --name "new prompt" --baseline "" --fail-on "score<-0.05"
 */
import type { ScorerConfig } from "@agentscope/schema";
import { AgentScope, redactKeys } from "@agentscope/sdk";
import { createConcierge } from "../src/concierge.ts";
import { createExpert } from "../src/expert.ts";

const scope = new AgentScope({ redact: redactKeys() });
const concierge = createConcierge(scope, createExpert(scope));

export const scorers: ScorerConfig[] = [
  // Each dataset item lists the tool it needs in expected.tools.
  { type: "tool_sequence", name: "uses the right tool" },
  {
    type: "llm_judge",
    name: "helpful and honest",
    rubric:
      "The reply answers the customer's message using facts from the store (compare with the " +
      "reference answer), never claims a return was started when it was refused, and is at most " +
      "three sentences.",
  },
];

export default async function task(input: unknown) {
  const message = String((input as { message?: string }).message ?? "");
  return (await concierge.chat(message, `eval-${crypto.randomUUID()}`, "eval")).reply;
}
