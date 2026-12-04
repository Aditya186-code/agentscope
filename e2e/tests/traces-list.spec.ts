import { expect, test } from "@playwright/test";
import { createKey, row, sendTrace, signUp, waitForTrace } from "./helpers";

test("query bar filters, stays in sync with the controls, and views can be saved", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);
  await sendTrace(key, { name: "e2e-list-ok" });
  await sendTrace(key, { name: "e2e-list-bad", fail: true });
  await waitForTrace(page, "e2e-list-bad");
  await expect(row(page, "e2e-list-ok")).toBeVisible();

  // Failed runs say so in words, not just color.
  await expect(row(page, "e2e-list-bad")).toContainText(/failed/i);

  // Typing a filter token applies it.
  const bar = page.locator("#trace-search");
  await bar.fill("status:error");
  await expect(page).toHaveURL(/status=error/);
  await expect(row(page, "e2e-list-ok")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Errors" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // A control rewrites the bar.
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(bar).toHaveValue("status:ok");
  await expect(row(page, "e2e-list-bad")).toHaveCount(0);

  // Save it as a view, clear, and reopen it from the menu.
  await page.locator("summary", { hasText: "Views" }).click();
  await page.getByRole("button", { name: "+ Save current view" }).click();
  await page.getByLabel("View name").fill("Good runs");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("summary", { hasText: "Good runs" })).toBeVisible(); // menu shows the view

  await page.getByRole("button", { name: /^Clear/ }).click();
  await expect(page).toHaveURL(/\/traces$/);
  await expect(bar).toHaveValue("");
  await page.locator("summary", { hasText: "Views" }).click();
  await page.getByRole("link", { name: "Good runs" }).click();
  await expect(page).toHaveURL(/status=ok/);
  await expect(row(page, "e2e-list-ok")).toBeVisible();
});
