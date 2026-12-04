import { expect, test } from "@playwright/test";
import { createKey, sendTrace, signUp } from "./helpers";

test("home: totals, charts, breakdowns, drill-down and zoom", async ({ page }) => {
  await signUp(page, "Overview Tester");
  await page.goto("/overview");
  await expect(page.getByText("No runs in this window")).toBeVisible();

  const key = await createKey(page);
  await sendTrace(key, { name: "e2e-ok-1" });
  await sendTrace(key, { name: "e2e-ok-2" });
  await sendTrace(key, { name: "e2e-bad", fail: true });

  const tile = (label: string) =>
    page.locator("main").getByRole("link", { name: new RegExp(`^${label}`) });
  await expect(async () => {
    await page.goto("/overview?range=1h");
    await expect(tile("Runs")).toContainText("3", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(tile("Error rate")).toContainText("33%");
  await expect(page.getByRole("img", { name: /^Runs/ })).toBeVisible();

  // Keyboard: focus a chart, arrow keys show the values for one bucket.
  await page.getByRole("img", { name: /^Runs/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("status").filter({ hasText: "Failed" })).toBeVisible();

  // Enter opens the runs in that bucket's window.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/traces\?.*from=\d+&to=\d+/);
  await page.goBack();

  // Breakdowns link to the runs behind them.
  await expect(page.getByRole("link", { name: "e2e-bad", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cost by model" })).toBeVisible();

  // Drag across a chart: zoom into that window, then reset.
  const chart = page.getByRole("img", { name: /^Runs/ });
  const box = await chart.boundingBox();
  if (!box) throw new Error("no chart");
  await page.mouse.move(box.x + box.width * 0.3, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + 50, { steps: 8 });
  await page.mouse.up();
  await expect(page).toHaveURL(/\/overview\?from=\d+&to=\d+/);
  await expect(page.getByText("Zoomed")).toBeVisible();
  await page.getByRole("link", { name: "Reset zoom" }).click();
  await expect(page).toHaveURL(/range=24h/);

  await page.goto("/overview?range=1h");
  await tile("Error rate").click();
  await expect(page).toHaveURL(/\/traces\?.*status=error/);
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(1);
});
