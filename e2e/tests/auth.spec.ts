import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("signed-out visitors are sent to login", async ({ page }) => {
  await page.goto("/traces");
  await expect(page).toHaveURL(/\/login/);
});

test("sign up, sign out, wrong password, sign back in", async ({ page }) => {
  const email = await signUp(page);
  await expect(page.getByRole("heading", { name: "Send your first trace" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");

  await page.fill("#email", email);
  await page.fill("#password", "not-the-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Invalid email or password");

  await page.fill("#password", "e2e-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/traces");
});
