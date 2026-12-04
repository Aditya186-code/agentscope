import { expect, type Page } from "@playwright/test";

export const INGEST = process.env.E2E_INGEST_URL ?? "http://localhost:4000";

export async function signUp(page: Page, name = "E2E Tester") {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@agentscope.local`;
  await page.goto("/login");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.fill("#name", name);
  await page.fill("#email", email);
  await page.fill("#password", "e2e-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/traces");
  await page.waitForLoadState("networkidle");
  return email;
}

export async function createKey(page: Page, name = "e2e") {
  // The keys panel is lazy: let it hydrate before typing, or the input can be reset.
  await page.goto("/settings", { waitUntil: "networkidle" });
  await page.fill("#key-name", name);
  await page.getByRole("button", { name: "Create key" }).click();
  const key = (await page.locator('code[title="API key"]').textContent())?.trim() ?? "";
  expect(key).toMatch(/^as_live_/);
  await page.getByRole("button", { name: "I've saved it" }).click();
  return key;
}

const now = Date.now();
const iso = (ms: number) => new Date(now + ms).toISOString();

/** Sends one small agent trace (root + llm + failing tool) straight to ingest. */
export async function sendTrace(key: string, opts: { name?: string; fail?: boolean } = {}) {
  const id = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const name = opts.name ?? "e2e-agent";
  const batch = [
    {
      type: "span-start",
      span: {
        id: `${id}-root`,
        traceId: id,
        name,
        type: "agent",
        startTime: iso(0),
        input: { question: "where is my order?" },
      },
    },
    {
      type: "span-start",
      span: {
        id: `${id}-llm`,
        traceId: id,
        parentId: `${id}-root`,
        name: "anthropic.messages.create",
        type: "llm",
        startTime: iso(10),
        model: "claude-opus-5-5",
        input: { system: "Be brief.", messages: [{ role: "user", content: "where is my order?" }] },
      },
    },
    {
      type: "span-end",
      span: {
        id: `${id}-llm`,
        traceId: id,
        endTime: iso(900),
        model: "claude-opus-5-5",
        output: { content: [{ type: "text", text: "Let me check." }] },
        usage: { promptTokens: 1200, completionTokens: 80 },
      },
    },
    {
      type: "span-start",
      span: {
        id: `${id}-tool`,
        traceId: id,
        parentId: `${id}-root`,
        name: "lookup_order",
        type: "tool",
        startTime: iso(950),
        input: { orderId: "9999" },
      },
    },
    {
      type: "span-end",
      span: {
        id: `${id}-tool`,
        traceId: id,
        endTime: iso(1100),
        status: opts.fail ? "error" : "ok",
        errorMessage: opts.fail ? "Order 9999 not found" : undefined,
        output: opts.fail ? undefined : { status: "shipped" },
      },
    },
    {
      type: "span-end",
      span: {
        id: `${id}-root`,
        traceId: id,
        endTime: iso(1200),
        output: "It shipped.",
        status: opts.fail ? "error" : "ok",
      },
    },
  ];
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch }),
  });
  expect(res.status).toBe(202);
  return id;
}

/** Waits until the trace list shows `text` (ingest may be async via the worker). */
export async function waitForTrace(page: Page, text: string) {
  await expect(async () => {
    await page.goto("/traces");
    await expect(row(page, text)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

/** A row in the trace list (avoids matching the hidden <option>s in the filter dropdowns). */
export const row = (page: Page, text: string) =>
  page.locator("tbody tr[data-row]", { hasText: text });
