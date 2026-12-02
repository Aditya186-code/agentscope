import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, row, sendTrace, signUp, waitForTrace } from "./helpers";

async function upload(key: string, body: unknown) {
  const res = await fetch(`${INGEST}/v1/experiments`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(202);
}

test("trace → dataset → JSONL import/export → two experiments → compare", async ({ page }) => {
  await signUp(page);
  const key = await createKey(page);
  await sendTrace(key, { name: "e2e-for-dataset" });
  await waitForTrace(page, "e2e-for-dataset");

  // + Dataset from the root span, into a new dataset.
  await row(page, "e2e-for-dataset").click();
  await page.waitForURL(/\/traces\/e2e-/);
  await page.getByRole("button", { name: "+ Dataset" }).click();
  const dialog = page.getByRole("dialog", { name: "Add to dataset" });
  await expect(dialog.locator("#ds-input")).toHaveValue(/where is my order\?/);
  await dialog.locator("#ds-new-name").fill("e2e-cases");
  await dialog.locator("#ds-expected").fill("It shipped.");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await dialog.getByRole("link", { name: "e2e-cases" }).click();

  // Dataset page: the item, linked back to its trace; import two more from JSONL.
  await page.waitForURL(/\/datasets\/[0-9a-f-]{36}$/);
  const datasetId = page.url().split("/").pop() as string;
  await expect(page.getByRole("link", { name: "trace →" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "more.jsonl",
    mimeType: "application/x-ndjson",
    buffer: Buffer.from(
      '{"input":{"question":"refund 4471?"},"expected":"denied"}\n{"input":"status 6033"}\nbroken\n',
    ),
  });
  await expect(page.getByText(/Imported 2 items · skipped: Line 3/)).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  const exported = await page.request.get(`/api/datasets/${datasetId}/export`);
  expect((await exported.text()).trim().split("\n")).toHaveLength(3);

  // Two experiments over it: B fixes item 2 but breaks item 1.
  const res = (s1: number, s2: number) => [
    { itemId: "i1", input: "q1", output: "a", scores: { exact: { score: s1 } } },
    { itemId: "i2", input: "q2", output: "b", scores: { exact: { score: s2 } } },
  ];
  await upload(key, { id: randomUUID(), name: "e2e prompt A", datasetId, results: res(1, 0) });
  await new Promise((r) => setTimeout(r, 20));
  await upload(key, { id: randomUUID(), name: "e2e prompt B", datasetId, results: res(0, 1) });

  await expect(async () => {
    await page.goto("/experiments");
    await expect(page.getByRole("link", { name: "e2e prompt B" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.getByLabel("Select e2e prompt A").check();
  await page.getByLabel("Select e2e prompt B").check();
  await page.getByRole("button", { name: "Compare A ↔ B" }).click();
  await page.waitForURL(/\/experiments\/compare\?/);
  await expect(page.getByRole("heading", { name: /e2e prompt A.*e2e prompt B/ })).toBeVisible();
  await expect(page.locator('tr[data-change="regressed"]')).toHaveCount(1);
  await expect(page.locator('tr[data-change="improved"]')).toHaveCount(1);
  await page.getByRole("link", { name: /Regressed/ }).click();
  await expect(page.locator("tbody tr[data-change]")).toHaveCount(1);
});
