import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

const bg = (page: import("@playwright/test").Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("theme toggle: system → light → dark, survives reload without a flash", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await signUp(page);
  const toggle = page.getByRole("button", { name: /theme$/i }).first();
  await expect(toggle).toHaveAccessibleName("System theme");
  const light = await bg(page);

  await toggle.click(); // → light
  await expect(toggle).toHaveAccessibleName("Light theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await toggle.click(); // → dark
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await bg(page);
  expect(dark).not.toBe(light);

  // Applied before paint on the next load (the inline script), on every page type.
  for (const path of ["/review", "/docs/quickstart", "/settings"]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await bg(page)).toBe(dark);
    if (process.env.E2E_SCREENSHOT_DIR)
      await page.screenshot({
        path: `${process.env.E2E_SCREENSHOT_DIR}/dark${path.replace(/\//g, "_")}.png`,
      });
  }

  // Back to system: follows the OS again.
  await page.goto("/traces");
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await bg(page)).toBe(dark);
});
