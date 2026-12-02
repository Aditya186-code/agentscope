import { expect, test } from "@playwright/test";
import { row, sendTrace, signUp } from "./helpers";

test("new project: create a key on the empty page, snippet has it, first trace shows up", async ({
  page,
}) => {
  await signUp(page);
  await expect(page.getByRole("heading", { name: "Send your first trace" })).toBeVisible();
  await page.getByRole("button", { name: "Create key" }).click();
  const key = (await page.locator('code[title="API key"]').textContent())?.trim() ?? "";
  expect(key).toMatch(/^as_live_/);
  await expect(page.locator("pre").filter({ hasText: `AGENTSCOPE_API_KEY=${key}` })).toBeVisible();
  await page.getByRole("tab", { name: "Python" }).click();
  await expect(page.locator("pre").filter({ hasText: "wrap_anthropic" })).toBeVisible();

  await sendTrace(key, { name: "e2e-first" });
  // The page refreshes itself every 5 s.
  await expect(row(page, "e2e-first")).toBeVisible({ timeout: 15_000 });
});
