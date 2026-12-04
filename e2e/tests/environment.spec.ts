import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** One root span per run; `eval` tags it as an eval/CI run. */
async function sendRun(key: string, name: string, tags: string[]) {
  const id = `${name}-${Date.now()}`;
  const now = Date.now();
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
            name,
            type: "agent",
            startTime: new Date(now - 2_000).toISOString(),
            tags,
          },
        },
        { type: "span-end", span: { id, traceId: id, endTime: new Date(now).toISOString() } },
      ],
    }),
  });
  expect(res.status).toBe(202);
}

test("eval runs stay out of production views; the sidebar switch shows them", async ({ page }) => {
  await signUp(page);
  const key = await createKey(page);
  await sendRun(key, "e2e-prod-run", ["live"]);
  await sendRun(key, "e2e-eval-run", ["eval"]);

  // Default: Production (eval runs hidden).
  await page.goto("/traces");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("e2e-prod-run")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });
  await expect(page.getByText("e2e-eval-run")).toHaveCount(0);
  const sw = page.getByRole("group", { name: "Show runs from" });
  await expect(sw.getByRole("button", { name: "Production" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await sw.getByRole("button", { name: "Evals" }).click();
  await expect(page.getByText("e2e-eval-run")).toBeVisible();
  await expect(page.getByText("e2e-prod-run")).toHaveCount(0);

  // The choice sticks across pages and reloads.
  await page.reload();
  await expect(sw.getByRole("button", { name: "Evals" })).toHaveAttribute("aria-pressed", "true");

  await sw.getByRole("button", { name: "All" }).click();
  await expect(page.getByText("e2e-eval-run")).toBeVisible();
  await expect(page.getByText("e2e-prod-run")).toBeVisible();
});
