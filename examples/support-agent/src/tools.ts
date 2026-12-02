import type Anthropic from "@anthropic-ai/sdk";

/** Fake store data so the example runs anywhere. */
const ORDERS: Record<
  string,
  { item: string; status: string; shippedDaysAgo: number; total: number }
> = {
  "4471": { item: "Trail running shoes", status: "delivered", shippedDaysAgo: 41, total: 129 },
  "5120": { item: "Rain jacket", status: "delivered", shippedDaysAgo: 6, total: 89 },
  "6033": { item: "Headlamp", status: "in transit", shippedDaysAgo: 2, total: 34 },
};

const POLICY = [
  "Refunds are available within 30 days of shipment for unused items.",
  "Orders still in transit can be cancelled for a full refund.",
  "Refunds go back to the original payment method within 5 business days.",
];

export const tools: Anthropic.Tool[] = [
  {
    name: "lookup_order",
    description:
      "Look up an order by its number. Returns item, status, days since shipment and total.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string", description: "Order number, e.g. 4471" } },
      required: ["order_id"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "search_refund_policy",
    description: "Search the store's refund policy. Always check it before issuing a refund.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "issue_refund",
    description: "Issue a refund for an order. Only call this when the policy allows it.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
      additionalProperties: false,
    },
    strict: true,
  },
];

export const toolTypes: Record<string, "tool" | "retrieval"> = {
  lookup_order: "tool",
  search_refund_policy: "retrieval",
  issue_refund: "tool",
};

export async function runTool(name: string, input: Record<string, string>): Promise<unknown> {
  await new Promise((r) => setTimeout(r, 30 + Math.random() * 120));
  switch (name) {
    case "lookup_order": {
      const order = ORDERS[input.order_id ?? ""];
      if (!order) throw new Error(`order ${input.order_id} not found`);
      return { order_id: input.order_id, ...order };
    }
    case "search_refund_policy":
      return { results: POLICY };
    case "issue_refund": {
      const order = ORDERS[input.order_id ?? ""];
      if (!order) throw new Error(`order ${input.order_id} not found`);
      return { refunded: order.total, order_id: input.order_id };
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}
