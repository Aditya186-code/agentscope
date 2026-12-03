import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

test("overview suggests prompt caching for a long, uncached prompt", async ({ page }) => {
  await signUp(page);
  const key = await createKey(page);
  const t = (ms: number) => new Date(Date.now() - 60_000 + ms).toISOString();
  const batch = Array.from({ length: 25 }, (_, i) => {
    const id = `e2e-cost-${Date.now()}-${i}`;
    return [
      {
        type: "span-start",
        span: {
          id,
          traceId: id,
          name: "messages.create",
          type: "llm",
          startTime: t(i * 1000),
          model: "claude-opus-5-5",
          input: {
            system: "You are a support agent. Long policy text…",
            messages: [{ role: "user", content: `q${i}` }],
          },
        },
      },
      {
        type: "span-end",
        span: {
          id,
          traceId: id,
          endTime: t(i * 1000 + 500),
          usage: {
            promptTokens: 5000,
            completionTokens: 150,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        },
      },
    ];
  }).flat();
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch }),
  });
  expect(res.status).toBe(202);

  await page.goto("/overview");
  const section = page.locator("section", {
    has: page.getByRole("heading", { name: "Spend less" }),
  });
  await expect(async () => {
    await page.reload();
    await expect(
      section.getByText(/Cache the prompt prefix of prompt \w{8} on claude-opus-5-5/),
    ).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });
  await expect(section.getByText(/0% of\s+prompt tokens from cache/)).toBeVisible();
  await section.getByRole("link", { name: "See these runs →" }).click();
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(25);
});
