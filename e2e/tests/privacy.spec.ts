import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

test("PII masking: with it on, emails and card numbers never reach storage", async ({ page }) => {
  await signUp(page);
  const key = await createKey(page);

  await page.goto("/settings?tab=privacy");
  await expect(page.getByText("PII masking is off")).toBeVisible();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByText("PII masking is on")).toBeVisible();

  const id = randomUUID();
  const t = (ms: number) => new Date(Date.now() - 5_000 + ms).toISOString();
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      batch: [
        {
          type: "span-start",
          span: {
            id,
            traceId: id,
            name: "refund-agent",
            type: "agent",
            startTime: t(0),
            input: { message: "Refund jane.doe@example.com, card 4242 4242 4242 4242" },
          },
        },
        {
          type: "span-end",
          span: { id, traceId: id, endTime: t(800), output: "Refunded order 551 for [customer]" },
        },
      ],
    }),
  });
  expect(res.status).toBe(202);

  await expect(async () => {
    await page.goto(`/traces/${id}`);
    await expect(page.getByText("refund-agent").first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });
  await expect(page.getByText(/Refund \[email\], card \[card\]/).first()).toBeVisible();
  await expect(page.getByText("jane.doe@example.com")).toHaveCount(0);
  await expect(page.getByText(/order 551/).first()).toBeVisible(); // ordinary numbers kept
});

test("retention setting sticks; deleting a user's data erases only their traces", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);

  const send = async (name: string, userId: string) => {
    const id = randomUUID();
    const t = new Date(Date.now() - 5_000).toISOString();
    const res = await fetch(`${INGEST}/v1/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        batch: [
          {
            type: "span-start",
            span: { id, traceId: id, name, type: "agent", startTime: t, userId },
          },
        ],
      }),
    });
    expect(res.status).toBe(202);
  };
  await send("erase-me-run", "user-erase");
  await send("keep-me-run", "user-keep");
  await expect(async () => {
    await page.goto("/traces");
    await expect(page.getByText("erase-me-run")).toBeVisible({ timeout: 1_000 });
    await expect(page.getByText("keep-me-run")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });

  await page.goto("/settings?tab=privacy");
  await page.locator("#retention-days").selectOption("30");
  await page.getByRole("button", { name: "Save retention" }).click();
  await page.reload();
  await expect(page.locator("#retention-days")).toHaveValue("30");

  await page.getByLabel("User id to erase").fill("user-erase");
  await page.getByRole("button", { name: "Delete data" }).click(); // blocked: not confirmed
  await expect(page.getByText(/Deleted \d+ trace/)).toHaveCount(0);
  await page.getByLabel("This can't be undone").check();
  await page.getByRole("button", { name: "Delete data" }).click();
  await expect(page.getByText("Deleted 1 trace.")).toBeVisible();

  await page.goto("/traces");
  await expect(page.getByText("keep-me-run")).toBeVisible();
  await expect(page.getByText("erase-me-run")).toHaveCount(0);
});
