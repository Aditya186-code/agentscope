import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** planner → researcher (LLM + 2 searches, one failing) → writer; planner calls researcher twice. */
async function sendMultiAgentRun(key: string) {
  const traceId = randomUUID();
  const base = Date.now() - 60_000;
  const batch: unknown[] = [];
  const span = (
    id: string,
    parentId: string | null,
    type: string,
    name: string,
    at: number,
    extra: Record<string, unknown> = {},
    end: Record<string, unknown> = {},
  ) => {
    batch.push({
      type: "span-start",
      span: {
        id,
        traceId,
        parentId,
        name,
        type,
        startTime: new Date(base + at).toISOString(),
        ...extra,
      },
    });
    batch.push({
      type: "span-end",
      span: { id, traceId, endTime: new Date(base + at + 500).toISOString(), ...end },
    });
  };
  const id = () => randomUUID();
  const root = id();
  span(root, null, "agent", "planner", 0);
  for (const at of [100, 2000]) {
    const r = id();
    span(r, root, "agent", "researcher", at);
    span(id(), r, "llm", "claude", at + 10, { model: "claude-sonnet-5-5" });
    span(id(), r, "tool", "web_search", at + 20);
    if (at === 2000) {
      span(
        id(),
        r,
        "tool",
        "web_search",
        at + 30,
        {},
        { status: "error", errorMessage: "timeout" },
      );
      span(id(), r, "agent", "writer", at + 40, { input: { draft: "x" } });
    }
  }
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch }),
  });
  expect(res.status).toBe(202);
  return traceId;
}

test("multi-agent runs show an agent graph; clicking an agent selects its span", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);
  const traceId = await sendMultiAgentRun(key);

  await expect(async () => {
    await page.goto(`/traces/${traceId}`);
    await expect(page.getByRole("button", { name: "3 agents" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [1_000] });

  // The button is server-rendered; a key pressed before hydration is lost, so retry
  // (only while the graph is still closed: `g` toggles it).
  const graph = page.getByRole("region", { name: "Agent graph" });
  await expect(async () => {
    if (!(await graph.isVisible())) await page.keyboard.press("g");
    await expect(graph).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  await expect(graph.getByText("3 agents · 3 handoffs")).toBeVisible();
  const researcher = graph.getByRole("button", { name: /researcher/ });
  await expect(researcher).toContainText("×2");
  await expect(researcher).toContainText("2 LLM · 3 tools");
  await expect(researcher).toContainText("1 error");
  await expect(researcher).toContainText("web_search ×3");
  if (process.env.E2E_SCREENSHOT) await page.screenshot({ path: process.env.E2E_SCREENSHOT });

  await graph.getByRole("button", { name: /writer/ }).click();
  await expect(page).toHaveURL(/span=/);
  await expect(page.getByText('"draft"').first()).toBeVisible();

  await page.keyboard.press("g");
  await expect(graph).toHaveCount(0);
});
