import { expect, test } from "@playwright/test";
import { createKey, INGEST, row, sendTrace, signUp, waitForTrace } from "./helpers";

test("create key → ingest → find the trace → inspect the failing step → revoke key", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);
  await sendTrace(key, { name: "e2e-happy" });
  await sendTrace(key, { name: "e2e-broken", fail: true });

  await waitForTrace(page, "e2e-broken");
  await expect(row(page, "e2e-happy")).toBeVisible();

  // Search reaches inside the steps: the error text is only on the failing tool span.
  await page.locator("#trace-search").fill("ORDER 9999 NOT FOUND");
  await expect(page).toHaveURL(/q=ORDER/);
  await expect(row(page, "e2e-happy")).toHaveCount(0);
  await expect(row(page, "e2e-broken")).toBeVisible();
  await page.locator("#trace-search").fill("");
  await expect(row(page, "e2e-happy")).toBeVisible();

  // Errors filter keeps only the failing trace, and lives in the URL.
  await page.getByRole("button", { name: "Errors" }).click();
  await expect(page).toHaveURL(/status=error/);
  await expect(row(page, "e2e-happy")).toHaveCount(0);

  // Open it and inspect the failed tool call.
  await row(page, "e2e-broken").click();
  await page.waitForURL(/\/traces\/e2e-/);
  // Agent runs open in Transcript: the failed call reads as one red line.
  await expect(page.getByRole("tab", { name: "Transcript" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByText("✕ Order 9999 not found")).toBeVisible();
  // t switches to Tree; e jumps to the failed step and the inspector shows its error.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("t");
  await expect(page.getByRole("tab", { name: "Tree" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("e");
  await expect(page.getByText("Order 9999 not found", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/span=/);
  // The view is remembered.
  await page.reload();
  await expect(page.getByRole("tab", { name: "Tree" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("t");

  // Revoke: the same key is rejected by ingest afterwards.
  await page.goto("/settings");
  await page.getByRole("button", { name: "Revoke…" }).click();
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByText(/^Revoked /)).toBeVisible();
  await expect(async () => {
    const res = await fetch(`${INGEST}/v1/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ batch: [] }),
    });
    expect(res.status).toBe(401);
  }).toPass({ timeout: 2_000 }); // instant via Redis, not the 60 s cache TTL
});

test("projects are isolated and the ⌘K palette switches between them", async ({ page }) => {
  await signUp(page, "Iso Tester");
  const key = await createKey(page);
  await sendTrace(key, { name: "e2e-in-default" });
  await waitForTrace(page, "e2e-in-default");

  await page.getByRole("button", { name: /Switch project/ }).click();
  await page.getByRole("button", { name: "+ New project" }).click();
  await page.fill("#new-project", "Second");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name: "Send your first trace" })).toBeVisible();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.waitFor();
  await page.keyboard.type("switch default");
  await page.keyboard.press("Enter");
  await expect(row(page, "e2e-in-default")).toBeVisible();
});

test("⌘K palette: filter preset, free-text search, Esc", async ({ page }) => {
  await signUp(page, "Palette Tester");
  const palette = page.getByRole("dialog", { name: "Command palette" });

  await page.keyboard.press("Control+k");
  await palette.waitFor();
  await page.keyboard.type("show errors");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/status=error/);

  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Open command palette" }).click();
  await palette.waitFor();
  await page.keyboard.type("refund");
  await page.getByRole("option", { name: 'Search traces for "refund"' }).click();
  await expect(page).toHaveURL(/q=refund/);

  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Control+k");
  await palette.waitFor();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
});
