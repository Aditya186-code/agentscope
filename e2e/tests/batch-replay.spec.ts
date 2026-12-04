import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

/** Fake streaming Messages API: answers "Changed answer" to "q-change", else "Old answer". */
function fakeAnthropic() {
  const systems: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const r = JSON.parse(body || "{}");
      systems.push(String(r.system));
      const text = JSON.stringify(r.messages).includes("q-change")
        ? "Changed answer"
        : "Old answer";
      const events: [string, unknown][] = [
        [
          "message_start",
          {
            type: "message_start",
            message: {
              id: "m",
              type: "message",
              role: "assistant",
              model: r.model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 40, output_tokens: 1 },
            },
          },
        ],
        [
          "content_block_start",
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        ],
        [
          "content_block_delta",
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
        ],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
        [
          "message_delta",
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 3 },
          },
        ],
        ["message_stop", { type: "message_stop" }],
      ];
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [event, data] of events)
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      res.end();
    });
  });
  return { server, systems };
}

/** A one-call run with system "Be brief."; `fail` marks the run as failed. */
async function sendRun(key: string, question: string, fail = false) {
  const id = `e2e-batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const t = (ms: number) => new Date(Date.now() - 5_000 + ms).toISOString();
  const req = {
    model: "claude-opus-5-5",
    max_tokens: 256,
    system: "Be brief.",
    messages: [{ role: "user", content: question }],
  };
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      batch: [
        {
          type: "span-start",
          span: {
            id: `${id}-r`,
            traceId: id,
            name: "e2e-batch",
            type: "agent",
            startTime: t(0),
            input: question,
          },
        },
        {
          type: "span-start",
          span: {
            id: `${id}-l`,
            traceId: id,
            parentId: `${id}-r`,
            name: "anthropic.messages.create",
            type: "llm",
            model: req.model,
            startTime: t(10),
            input: req,
          },
        },
        {
          type: "span-end",
          span: {
            id: `${id}-l`,
            traceId: id,
            endTime: t(300),
            output: { content: [{ type: "text", text: "Old answer" }], stop_reason: "end_turn" },
            usage: { promptTokens: 40, completionTokens: 3 },
          },
        },
        {
          type: "span-end",
          span: {
            id: `${id}-r`,
            traceId: id,
            endTime: t(400),
            ...(fail
              ? { status: "error", error: { message: "bad answer" } }
              : { output: "Old answer" }),
          },
        },
      ],
    }),
  });
  expect(res.status).toBe(202);
}

test("batch replay: edit a prompt version, replay its runs, see fixed / changed / same", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { server, systems } = fakeAnthropic();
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

    await sendRun(key, "q-same");
    await sendRun(key, "q-change");
    await sendRun(key, "q-fail", true);

    await page.goto("/prompts");
    await expect(async () => {
      await page.reload();
      await expect(page.getByRole("link", { name: "↻ Try an edit" })).toBeVisible({
        timeout: 1_000,
      });
    }).toPass({ timeout: 20_000, intervals: [1_000] });
    await page.getByRole("link", { name: "↻ Try an edit" }).click();

    await expect(page.getByText(/3 recent runs/)).toBeVisible();
    await expect(page.locator("#br-system")).toHaveValue("Be brief.");
    await page.fill("#br-system", "Be brief. Be kind.");
    await page.fill("#br-name", "Kinder");
    await page.getByRole("button", { name: "↻ Replay runs" }).click();
    await page.waitForURL(/\/replays\/[0-9a-f-]{36}$/);

    const summary = page.getByRole("region", { name: "Summary" });
    await expect(summary.getByText("fixed")).toBeVisible({ timeout: 30_000 });
    await expect(summary.getByText("changed")).toBeVisible();
    await expect(summary.getByText("same")).toBeVisible();
    await expect(page.getByText("Replaying…")).toHaveCount(0);
    expect(systems.filter((s) => s === "Be brief. Be kind.")).toHaveLength(3);

    await page.goto("/replays");
    await expect(page.getByRole("link", { name: "Kinder" })).toBeVisible();
  } finally {
    server.close();
  }
});
