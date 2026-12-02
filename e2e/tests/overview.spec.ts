import { expect, test } from "@playwright/test";
import { createKey, sendTrace, signUp } from "./helpers";

test("overview: totals, charts, and numbers that link to the traces behind them", async ({
  page,
}) => {
  await signUp(page, "Overview Tester");
  await page.goto("/overview");
  await expect(page.getByText("No traces in this range")).toBeVisible();

  const key = await createKey(page);
  await sendTrace(key, { name: "e2e-ok-1" });
  await sendTrace(key, { name: "e2e-ok-2" });
  await sendTrace(key, { name: "e2e-bad", fail: true });

  const tile = (label: string) =>
    page.locator("main").getByRole("link", { name: new RegExp(`^${label}`) });
  await expect(async () => {
    await page.goto("/overview?range=1h");
    await expect(tile("Traces")).toContainText("3", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(tile("Error rate")).toContainText("33%");
  await expect(page.getByRole("img", { name: /Traces chart/ })).toBeVisible();

  // Keyboard: focus a chart, arrow keys show the values for one bucket.
  await page.getByRole("img", { name: /Traces chart/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("status").filter({ hasText: "Failed" })).toBeVisible();

  await tile("Error rate").click();
  await expect(page).toHaveURL(/\/traces\?.*status=error/);
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(1);
});
