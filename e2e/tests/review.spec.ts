import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

async function sendRun(key: string, o: { ask: string; answer?: string; error?: string }) {
  const id = randomUUID();
  const t = (ms: number) => new Date(Date.now() - 10_000 + ms).toISOString();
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
            name: "support-agent",
            type: "agent",
            startTime: t(0),
            input: { message: o.ask },
          },
        },
        {
          type: "span-end",
          span: {
            id,
            traceId: id,
            endTime: t(400),
            output: o.answer,
            status: o.error ? "error" : "ok",
            errorMessage: o.error,
          },
        },
      ],
    }),
  });
  expect(res.status).toBe(202);
  return id;
}

test("review queue: queue failed runs and a run from its page, judge with keys, feed a dataset", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);
  await sendRun(key, { ask: "Cancel order 77", error: "OrderNotFound: 77" });
  const okRun = await sendRun(key, { ask: "Where is order 12?", answer: "It ships Friday." });

  await page.goto("/datasets");
  await page.locator("#new-dataset").fill("reviewed");
  await page.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/\/datasets\/[0-9a-f-]{36}$/);
  const datasetUrl = page.url();

  // Queue the ok run from its trace page.
  await expect(async () => {
    await page.goto(`/traces/${okRun}`);
    await expect(page.getByRole("button", { name: "Review later" })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 20_000, intervals: [1_000] });
  await page.getByRole("button", { name: "Review later" }).click();
  await expect(page.getByText("In review queue →")).toBeVisible();

  // Then add failed runs from the review page.
  await page.goto("/review");
  await expect(page.locator("#review-counts")).toHaveText("1 to review · 0 good · 0 bad");
  await page.locator("#review-source").selectOption("failed");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Added 1 run.")).toBeVisible();
  await expect(page.locator("#review-counts")).toHaveText("2 to review · 0 good · 0 bad");

  // First in queue: the manual one. Good → added to the dataset with its output.
  await expect(page.getByText("Where is order 12?")).toBeVisible();
  await page.locator("#review-dataset").selectOption({ label: "reviewed" });
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("g");
  await expect(page.locator("#review-counts")).toHaveText("1 to review · 1 good · 0 bad");

  // Next: the failed run. Write the right answer as the note, then b.
  await expect(page.getByText("Cancel order 77")).toBeVisible();
  await expect(page.getByText("OrderNotFound: 77")).toBeVisible();
  await page.keyboard.press("n");
  await page.keyboard.type("Say the order doesn't exist and offer to look it up by email.");
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  await expect(page.locator("#review-counts")).toHaveText("0 to review · 1 good · 1 bad");
  await expect(page.getByText("Nothing to review.")).toBeVisible();
  await expect(page.getByText("offer to look it up by email").first()).toBeVisible(); // recent list

  // The trace shows its verdict; the dataset got both runs.
  await page.goto(`/traces/${okRun}`);
  await expect(page.getByText("Reviewed: good")).toBeVisible();
  await page.goto(datasetUrl);
  await expect(page.getByText("It ships Friday.").first()).toBeVisible();
  await expect(page.getByText(/offer to look it up by email/).first()).toBeVisible();
});
