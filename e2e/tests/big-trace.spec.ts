import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** 10,000 spans: root → 100 LLM steps → 99 tool calls each. */
async function sendBigTrace(key: string) {
  const id = `e2e-big-${Date.now()}`;
  const t0 = Date.now() - 600_000;
  const iso = (ms: number) => new Date(t0 + ms).toISOString();
  const events: object[] = [];
  const add = (
    sid: string,
    parentId: string | null,
    name: string,
    type: string,
    start: number,
    dur: number,
  ) => {
    events.push({
      type: "span-start",
      span: { id: sid, traceId: id, parentId, name, type, startTime: iso(start) },
    });
    events.push({ type: "span-end", span: { id: sid, traceId: id, endTime: iso(start + dur) } });
  };
  add(`${id}-root`, null, "e2e-big-agent", "agent", 0, 500_000);
  for (let i = 0; i < 100; i++) {
    add(`${id}-l${i}`, `${id}-root`, `step ${i}`, "llm", i * 5000, 4900);
    for (let j = 0; j < 99; j++)
      add(`${id}-l${i}-t${j}`, `${id}-l${i}`, `tool ${i}.${j}`, "tool", i * 5000 + j * 49, 40);
  }
  for (let i = 0; i < events.length; i += 500) {
    const res = await fetch(`${INGEST}/v1/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ batch: events.slice(i, i + 500) }),
    });
    expect(res.status).toBe(202);
  }
  return id;
}

test("a 10,000-span trace opens and navigates quickly", async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page);
  const key = await createKey(page);
  const id = await sendBigTrace(key);

  // Wait until all spans are stored.
  await expect(async () => {
    await page.goto(`/traces/${id}`);
    await expect(page.getByText("10001", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000, intervals: [2_000] });

  const t = Date.now();
  await page.goto(`/traces/${id}`);
  await expect(page.getByText("e2e-big-agent").first()).toBeVisible();
  await page.getByText("step 0", { exact: true }).click();
  const openMs = Date.now() - t;

  const k = Date.now();
  for (let i = 0; i < 30; i++) await page.keyboard.press("j");
  await expect(page.locator('[data-id$="-l0-t29"]')).toHaveClass(/bg-accent-soft/);
  const keysMs = Date.now() - k;
  const rows = await page.locator("[data-id]").count();
  console.log(`big trace: open ${openMs} ms, 30× j ${keysMs} ms, ${rows} rows in DOM`);
  expect(rows).toBeLessThan(500); // virtualized
  expect(keysMs).toBeLessThan(3_000);
});
