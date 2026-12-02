import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** One finished run where the agent calls the same tool 3× with the same arguments. */
async function sendLoopingRun(key: string) {
  const id = `e2e-loop-${Date.now()}`;
  const t = (ms: number) => new Date(Date.now() - 5_000 + ms).toISOString();
  const tool = (i: number) => [
    {
      type: "span-start",
      span: {
        id: `${id}-t${i}`,
        traceId: id,
        parentId: `${id}-root`,
        name: "search_docs",
        type: "tool",
        startTime: t(100 + i * 100),
        input: { query: "refund policy" },
      },
    },
    {
      type: "span-end",
      span: { id: `${id}-t${i}`, traceId: id, endTime: t(150 + i * 100), output: [] },
    },
  ];
  const batch = [
    {
      type: "span-start",
      span: { id: `${id}-root`, traceId: id, name: "e2e-looper", type: "agent", startTime: t(0) },
    },
    ...tool(1),
    ...tool(2),
    ...tool(3),
    { type: "span-end", span: { id: `${id}-root`, traceId: id, endTime: t(900), output: "done" } },
  ];
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch }),
  });
  expect(res.status).toBe(202);
  return id;
}

test("a looping run becomes an issue; open it, jump to the step, resolve it", async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page);
  const key = await createKey(page);
  const traceId = await sendLoopingRun(key);

  // Scanned ~30 s after the run's last write.
  await page.goto("/issues");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("search_docs called 3× with the same arguments")).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 60_000, intervals: [3_000] });
  await expect(page.getByRole("link", { name: /Issues\s*1/ })).toBeVisible();

  await page.getByText("search_docs called 3× with the same arguments").click();
  await expect(page.getByText("Tool loop", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /Open the latest run/ }).click();
  await page.waitForURL(new RegExp(`/traces/${traceId}\\?span=${traceId}-t3`));
  await expect(page.getByRole("link", { name: /Tool loop/ })).toBeVisible();

  await page.getByRole("link", { name: /Tool loop/ }).click();
  await page.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
  await page.goto("/issues");
  await expect(page.getByText("No open issues")).toBeVisible();
});
