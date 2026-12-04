import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** Fake Anthropic Messages API (non-streaming): the judge always answers 4/5. */
function fakeJudge() {
  const models: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const r = JSON.parse(body || "{}");
      models.push(r.model);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "msg_judge",
          type: "message",
          role: "assistant",
          model: r.model,
          content: [{ type: "text", text: '{"score": 4, "reasoning": "Clear and polite."}' }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 300, output_tokens: 20 },
        }),
      );
    });
  });
  return { server, models };
}

async function sendRun(key: string, name: string, status: "ok" | "error") {
  const id = `e2e-score-${status}-${Date.now()}`;
  const t = (ms: number) => new Date(Date.now() - 5_000 + ms).toISOString();
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      batch: [
        {
          type: "span-start",
          span: {
            id,
            traceId: id,
            name,
            type: "agent",
            startTime: t(0),
            input: "Where is order 7?",
          },
        },
        {
          type: "span-end",
          span: {
            id,
            traceId: id,
            endTime: t(400),
            ...(status === "ok"
              ? { output: "It ships Friday." }
              : { status: "error", error: { message: "boom" } }),
          },
        },
      ],
    }),
  });
  expect(res.status).toBe(202);
  return id;
}

test("an online scoring rule judges finished runs; failed runs score 0 without a model call", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { server, models } = fakeJudge();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    await signUp(page);
    const key = await createKey(page);
    await page.goto("/settings?tab=provider");
    await page.fill("#provider-key", "sk-ant-e2e-fake-key");
    await page.fill("#provider-base-url", `http://localhost:${port}`);
    await page.getByRole("button", { name: "Save key" }).click();
    await expect(page.getByText(/•+\s*-key/)).toBeVisible();

    await page.goto("/settings?tab=scoring");
    await page.fill("#sr-name", "Helpful");
    await page.fill("#sr-sample", "100");
    await page.fill("#sr-rubric", "Answers the customer's question.");
    await page.getByRole("button", { name: "Add rule" }).click();
    await expect(page.getByText("all agents · 100% sampled")).toBeVisible();

    const ok = await sendRun(key, "e2e-scored", "ok");
    const failed = await sendRun(key, "e2e-scored", "error");

    // Scored right after the issue scan (~30 s after the run's last span).
    await page.goto(`/traces/${ok}`);
    await expect(async () => {
      await page.reload();
      await expect(page.getByText("Helpful 75%")).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 60_000, intervals: [3_000] });
    expect(models).toEqual(["claude-haiku-5-5"]);

    await page.goto(`/traces/${failed}`);
    await expect(page.getByText("Helpful 0%")).toBeVisible();
    expect(models).toHaveLength(1);

    await page.goto("/settings?tab=scoring");
    await expect(page.getByText(/2 scored · avg\s*38%/)).toBeVisible();
    await expect(page.getByText("1 below 50%", { exact: false })).toBeVisible();
  } finally {
    server.close();
  }
});
