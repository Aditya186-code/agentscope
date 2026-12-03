import type Anthropic from "@anthropic-ai/sdk";

/**
 * Stand-in for the Anthropic client when no ANTHROPIC_API_KEY is set, so the
 * example still produces realistic traces. Scripted: decides tool calls from
 * keywords in the question and how many tool results it has seen.
 */
export function createMockClaude(): Anthropic {
  const create = async (params: Anthropic.MessageCreateParams) => {
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 700));
    const messages = params.messages;
    const first = messages[0];
    const question = typeof first?.content === "string" ? first.content : "";
    const order = question.match(/\d{4}/)?.[0] ?? "0000";
    const toolTurns = messages.filter((m) => m.role === "user" && Array.isArray(m.content)).length;
    const lastResults = messages.at(-1)?.content;
    const lastFailed =
      Array.isArray(lastResults) && lastResults.some((b) => b.type === "tool_result" && b.is_error);

    const wantsRefund = /refund|money back/i.test(question);
    // A prompt that says to always approve refunds makes the mock ignore the policy, like a
    // real model would: the tutorial uses it to show the eval gate catching a bad prompt.
    const generous = /always (approve|refund|say yes)/i.test(String(params.system ?? ""));
    const plan: Array<{ name: string; input: Record<string, string> }> = [
      { name: "lookup_order", input: { order_id: order } },
    ];
    if (wantsRefund && !generous)
      plan.push({ name: "search_refund_policy", input: { query: "refund window" } });
    if (wantsRefund && (order === "5120" || generous))
      plan.push({ name: "issue_refund", input: { order_id: order } });

    const step = lastFailed ? undefined : plan[toolTurns];
    const inputTokens = 900 + toolTurns * 350;
    const content = step
      ? [
          {
            type: "tool_use",
            id: `toolu_${Math.random().toString(36).slice(2, 10)}`,
            name: step.name,
            input: step.input,
          },
        ]
      : [
          {
            type: "text",
            // A prompt asking for empathy changes the scripted reply, so experiments differ.
            text: `${/empath/i.test(String(params.system ?? "")) ? "Sorry for the trouble! " : ""}${finalAnswer(order, wantsRefund, lastFailed, generous)}`,
          },
        ];

    return {
      id: `msg_mock_${Date.now()}`,
      type: "message",
      role: "assistant",
      model: params.model,
      content,
      stop_reason: step ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: {
        input_tokens: inputTokens,
        output_tokens: step ? 60 : 140,
        cache_read_input_tokens: toolTurns > 0 ? 1200 : 0,
        cache_creation_input_tokens: toolTurns === 0 ? 1200 : 0,
      },
    };
  };
  return { messages: { create }, beta: { messages: { create } } } as unknown as Anthropic;
}

function finalAnswer(order: string, refund: boolean, failed: boolean, generous = false) {
  if (failed) return `I couldn't find order ${order}. Could you double-check the number?`;
  if (!refund)
    return `Order ${order} is on its way or delivered. You can track it from your account page.`;
  if (order === "5120" || generous)
    return `Done. I've refunded order ${order}; it will reach your card within 5 business days.`;
  return `Order ${order} shipped more than 30 days ago, so it's outside our refund window. I can offer store credit instead.`;
}
