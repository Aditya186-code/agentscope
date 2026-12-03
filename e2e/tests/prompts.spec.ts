import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** One run whose LLM call uses `system` as its system prompt. */
async function sendRun(key: string, system: string, fail = false) {
  const id = `e2e-prompt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const t = (ms: number) => new Date(Date.now() - 5_000 + ms).toISOString();
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      batch: [
        {
          type: "span-start",
          span: {
            id: `${id}-r`,
            traceId: id,
            name: "e2e-prompted",
            type: "agent",
            startTime: t(0),
          },
        },
        {
          type: "span-start",
          span: {
            id: `${id}-l`,
            traceId: id,
            parentId: `${id}-r`,
            name: "messages.create",
            type: "llm",
            startTime: t(10),
            model: "claude-opus-5-5",
            input: {
              system,
              tools: [{ name: "lookup_order", input_schema: { type: "object" } }],
              messages: [{ role: "user", content: "where?" }],
            },
          },
        },
        {
          type: "span-end",
          span: {
            id: `${id}-l`,
            traceId: id,
            endTime: t(300),
            ...(fail ? { status: "error", error: { message: "overloaded" } } : {}),
          },
        },
        { type: "span-end", span: { id: `${id}-r`, traceId: id, endTime: t(400) } },
      ],
    }),
  });
  expect(res.status).toBe(202);
  return id;
}

test("prompt versions are detected and compared; a version links to its runs", async ({ page }) => {
  await signUp(page);
  const key = await createKey(page);
  await sendRun(key, "You are a support agent. Be brief.");
  await sendRun(key, "You are a support agent. Be brief.", true);
  await new Promise((r) => setTimeout(r, 50));
  const newer = await sendRun(key, "You are a support agent. Ask for the order number first.");

  await page.goto("/prompts");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("v2", { exact: true })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });

  const v1 = page.locator("tr", { has: page.getByText("v1", { exact: true }) });
  await expect(v1).toContainText("Be brief.");
  await expect(v1).toContainText("50%"); // 1 of 2 calls failed
  await v1.getByText("Be brief.").first().click(); // expand
  await expect(v1.getByText("lookup_order")).toBeVisible();

  const v2 = page.locator("tr", { has: page.getByText("v2", { exact: true }) });
  await v2.getByRole("link", { name: /1 runs/ }).click();
  await page.waitForURL(/\/traces\?prompt=/);
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(1);
  await expect(page.locator(`tbody tr[data-href="/traces/${newer}"]`)).toBeVisible();
});
