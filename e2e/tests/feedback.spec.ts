import { expect, test } from "@playwright/test";
import { createKey, INGEST, sendTrace, signUp } from "./helpers";

test("end-user feedback from a browser lands on the trace and feeds the review queue", async ({
  page,
}) => {
  await signUp(page);
  const ingestKey = await createKey(page);
  const traceId = await sendTrace(ingestKey, { name: "feedback-agent" });

  // A feedback key (public, for the customer's frontend).
  await page.goto("/settings", { waitUntil: "networkidle" }); // panels are lazy: let them hydrate before typing
  await page.fill("#key-name", "web app");
  await page.locator("#key-scope").selectOption("feedback");
  await page.getByRole("button", { name: "Create key" }).click();
  await expect(page.getByText(/Feedback key "web app" created/)).toBeVisible();
  const key = (await page.locator('code[title="API key"]').first().textContent())?.trim() ?? "";
  expect(key).toMatch(/^as_live_/);

  // The feedback key can't send spans.
  const spans = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch: [] }),
  });
  expect(spans.status).toBe(401);

  // From the browser (another origin than ingest → CORS preflight), like a customer's app.
  const status = await page.evaluate(
    async ({ ingest, key, traceId }) => {
      const res = await fetch(`${ingest}/v1/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ traceId, score: "down", comment: "Wrong order", userId: "cust-1" }),
      });
      return res.status;
    },
    { ingest: INGEST, key, traceId },
  );
  expect(status).toBe(202);

  await expect(async () => {
    await page.goto(`/traces/${traceId}`);
    await expect(page.locator("#trace-feedback")).toHaveText("👎 1", { timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });
  await expect(page.locator("#trace-feedback")).toHaveAttribute("title", /cust-1: Wrong order/);

  await page.goto("/review");
  await page.locator("#review-source").selectOption("thumbs_down");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Added 1 run.")).toBeVisible();
});
