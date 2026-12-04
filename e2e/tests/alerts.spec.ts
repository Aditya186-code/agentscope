import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

test("alerts: webhook test message + score-drop alert from two experiments", async ({ page }) => {
  const hits: { kind: string; text: string; metric: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      hits.push(JSON.parse(body));
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const hook = `http://localhost:${(server.address() as AddressInfo).port}/hook`;
  try {
    await signUp(page);
    const key = await createKey(page);

    // Score-drop rule → webhook; then "Send test".
    await page.goto("/settings?tab=alerts", { waitUntil: "networkidle" }); // panels are lazy: let them hydrate before typing
    await page.locator("#alert-metric").selectOption("score_drop");
    await page.locator("#alert-threshold").fill("5");
    await page.locator("#alert-channel").selectOption("webhook");
    await page.locator("#alert-url").fill(hook);
    await page.getByRole("button", { name: "Add alert" }).click();
    await expect(page.getByText("Eval score drop > 5 pts")).toBeVisible();
    await page.getByRole("button", { name: "Send test" }).click();
    await expect(page.getByText("test sent")).toBeVisible();
    expect(hits.at(-1)).toMatchObject({ kind: "test" });

    // A dataset, then a good and a worse experiment on it.
    await page.goto("/datasets");
    await page.locator("#new-dataset").fill("alert-ds");
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForURL(/\/datasets\/[0-9a-f-]{36}$/);
    const datasetId = page.url().split("/").pop();
    const upload = async (name: string, score: number) => {
      const res = await fetch(`${INGEST}/v1/experiments`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          id: randomUUID(),
          name,
          datasetId,
          results: [{ itemId: "i1", input: "q", output: "a", scores: { exact: { score } } }],
        }),
      });
      expect(res.status).toBe(202);
    };
    await upload("good", 1);
    await new Promise((r) => setTimeout(r, 1500));
    await upload("worse", 0.5);
    await expect(async () => expect(hits.some((h) => h.kind === "fired")).toBe(true)).toPass({
      timeout: 15_000,
    });
    expect(hits.find((h) => h.kind === "fired")?.text).toContain("eval score drop is 50 pts");

    // Cost spike takes a multiplier; the daily digest needs no threshold.
    await page.goto("/settings?tab=alerts", { waitUntil: "networkidle" }); // panels are lazy: let them hydrate before typing
    await page.getByRole("button", { name: "+ Add alert" }).click();
    await page.locator("#alert-metric").selectOption("cost_spike");
    await expect(page.locator("#alert-threshold")).toHaveValue("3");
    await page.locator("#alert-url").fill(hook);
    await page.getByRole("button", { name: "Add alert" }).click();
    await expect(page.getByText("Cost per trace spike > 3.0× normal over 15 min")).toBeVisible();
    await page.getByRole("button", { name: "+ Add alert" }).click();
    await page.locator("#alert-metric").selectOption("daily_digest");
    await expect(page.locator("#alert-threshold")).toHaveCount(0);
    await page.locator("#alert-url").fill(hook);
    await page.getByRole("button", { name: "Add alert" }).click();
    await expect(page.getByText("Daily digest", { exact: true })).toBeVisible();
  } finally {
    server.close();
  }
});
