import type Anthropic from "@anthropic-ai/sdk";

/** A tiny in-memory store. Swap these functions for your real database/API calls. */
export const PRODUCTS = [
  {
    sku: "TENT-2P",
    name: "Ridgeline 2P Tent",
    price: 289,
    weightKg: 1.9,
    stock: 12,
    tags: ["tent", "backpacking", "3-season"],
  },
  {
    sku: "TENT-4P",
    name: "Basecamp 4P Tent",
    price: 449,
    weightKg: 4.8,
    stock: 0,
    tags: ["tent", "car camping", "family"],
  },
  {
    sku: "BAG-0C",
    name: "Summit 0°C Down Bag",
    price: 329,
    weightKg: 0.9,
    stock: 7,
    tags: ["sleeping bag", "down", "3-season"],
  },
  {
    sku: "BAG-M10",
    name: "Alpine -10°C Down Bag",
    price: 479,
    weightKg: 1.3,
    stock: 3,
    tags: ["sleeping bag", "down", "winter"],
  },
  {
    sku: "PACK-55",
    name: "Traverse 55L Pack",
    price: 239,
    weightKg: 1.6,
    stock: 20,
    tags: ["backpack", "multi-day"],
  },
  {
    sku: "STOVE-JET",
    name: "Jetflame Stove",
    price: 119,
    weightKg: 0.4,
    stock: 30,
    tags: ["stove", "cooking"],
  },
  {
    sku: "BOOT-GTX",
    name: "Talus GTX Boots",
    price: 199,
    weightKg: 1.2,
    stock: 9,
    tags: ["boots", "waterproof"],
  },
];

const DAY = 86_400_000;
export const ORDERS: Record<
  string,
  { email: string; items: string[]; total: number; daysAgo: number; status: string }
> = {
  "1001": {
    email: "maya@example.com",
    items: ["TENT-2P"],
    total: 289,
    daysAgo: 5,
    status: "delivered",
  },
  "1002": {
    email: "li@example.com",
    items: ["BAG-0C", "STOVE-JET"],
    total: 448,
    daysAgo: 12,
    status: "delivered",
  },
  "1003": {
    email: "sam@example.com",
    items: ["PACK-55"],
    total: 239,
    daysAgo: 64,
    status: "delivered",
  },
  "1004": {
    email: "ana@example.com",
    items: ["BOOT-GTX"],
    total: 199,
    daysAgo: 1,
    status: "shipped",
  },
};
export const RETURN_WINDOW_DAYS = 30;

export const tools: Anthropic.Tool[] = [
  {
    name: "search_products",
    description:
      "Search the catalog by keyword (e.g. 'tent', 'winter', 'down'). Returns matching products with price, weight and stock.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "get_order",
    description:
      "Look up an order by its 4-digit order number: items, total, status and how many days ago it was placed.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
    },
  },
  {
    name: "start_return",
    description: `Start a return for a delivered order. Only allowed within ${RETURN_WINDOW_DAYS} days of purchase; fails otherwise.`,
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" }, reason: { type: "string" } },
      required: ["order_id", "reason"],
    },
  },
  {
    name: "ask_gear_expert",
    description:
      "Ask the gear expert (a separate agent) for advice comparing products or choosing gear for a trip. Pass a self-contained question.",
    input_schema: {
      type: "object",
      properties: { question: { type: "string" } },
      required: ["question"],
    },
  },
];

export function searchProducts(query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = PRODUCTS.filter((p) =>
    words.some((w) => p.name.toLowerCase().includes(w) || p.tags.some((t) => t.includes(w))),
  );
  return { results: hits.length ? hits : [], note: hits.length ? undefined : "no matches" };
}

export function getOrder(orderId: string) {
  const o = ORDERS[orderId];
  if (!o) throw new Error(`order ${orderId} not found`);
  return {
    order_id: orderId,
    items: o.items,
    total: o.total,
    status: o.status,
    days_ago: o.daysAgo,
  };
}

export function startReturn(orderId: string, reason: string) {
  const o = ORDERS[orderId];
  if (!o) throw new Error(`order ${orderId} not found`);
  if (o.status !== "delivered")
    throw new Error(`order ${orderId} is ${o.status}, not delivered yet`);
  if (o.daysAgo > RETURN_WINDOW_DAYS)
    throw new Error(
      `order ${orderId} is ${o.daysAgo} days old; returns close after ${RETURN_WINDOW_DAYS} days`,
    );
  return {
    return_id: `R-${orderId}`,
    label_url: `https://example.com/labels/R-${orderId}.pdf`,
    reason,
    expires: new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10),
  };
}
