import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

const FIXED_PROMPT = "Be brief. Ask for the order number first.";

/**
 * Fake streaming Messages API. "Why did this fail?" (report_cause tool) → a system prompt
 * fix for the first llm span; anything else (the replays) → a plain answer.
 */
function fakeAnthropic() {
  const systems: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const r = JSON.parse(body || "{}");
      systems.push(typeof r.system === "string" ? r.system : JSON.stringify(r.system));
      const last = r.messages?.at(-1);
      const llmSpan = r.tools?.some((t: { name?: string }) => t.name === "report_cause")
        ? /\[span (\S+)\] llm/.exec(String(last?.content))?.[1]
        : undefined;
      const block = llmSpan
        ? {
            start: { type: "tool_use", id: "toolu_why", name: "report_cause", input: {} },
            delta: {
              type: "input_json_delta",
              partial_json: JSON.stringify({
                summary: "The agent guessed an order number.",
                culprit_span_id: llmSpan,
                cause: "The prompt doesn't say to ask for the order number.",
                confidence: "high",
                fix: {
                  kind: "system_prompt",
                  description: "Ask for the order number first.",
                  replay_span_id: llmSpan,
                  new_system_prompt: FIXED_PROMPT,
                },
              }),
            },
          }
        : {
            start: { type: "text", text: "" },
            delta: { type: "text_delta", text: "What is your order number?" },
          };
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
          { type: "content_block_start", index: 0, content_block: block.start },
        ],
        ["content_block_delta", { type: "content_block_delta", index: 0, delta: block.delta }],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
        [
          "message_delta",
          {
            type: "message_delta",
            delta: { stop_reason: llmSpan ? "tool_use" : "end_turn", stop_sequence: null },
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

/** A failed one-call run with system "Be brief." (same error → same issue). */
async function sendFailedRun(key: string, question: string) {
  const id = `e2e-fix-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
            name: "e2e-fixloop",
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
            output: { content: [{ type: "text", text: "Order 1 shipped." }] },
            usage: { promptTokens: 40, completionTokens: 3 },
          },
        },
        {
          type: "span-end",
          span: {
            id: `${id}-r`,
            traceId: id,
            endTime: t(400),
            status: "error",
            errorMessage: "guessed order number",
          },
        },
      ],
    }),
  });
  expect(res.status).toBe(202);
}

test("fix loop: explain an issue, test the fix on its runs, ship it, see it listed", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { server, systems } = fakeAnthropic();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    await signUp(page);
    const key = await createKey(page);
    await page.goto("/settings?tab=provider", { waitUntil: "networkidle" });
    await page.fill("#provider-key", "sk-ant-e2e-fake-key");
    await page.fill("#provider-base-url", `http://localhost:${port}`);
    await page.getByRole("button", { name: "Save key" }).click();
    await expect(page.getByText(/•+\s*-key/)).toBeVisible();

    await sendFailedRun(key, "where is my order?");
    await sendFailedRun(key, "did my order ship?");

    // Issues are scanned ~30 s after a run's last write.
    await page.goto("/issues");
    const issue = page.getByRole("link", { name: /guessed order number/ }).first();
    await expect(async () => {
      await page.reload();
      await expect(issue).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 75_000, intervals: [3_000] });
    await issue.click();
    await page.waitForURL(/\/issues\/[0-9a-f-]{36}$/);
    const issueUrl = page.url();

    // Explain the latest run (?why=1 opens the panel), then come back to the issue.
    await page.getByRole("link", { name: "Why did this fail?" }).click();
    await page.waitForURL(/why=1/);
    const summary = page.getByText("The agent guessed an order number.");
    await expect(async () => {
      if (!(await summary.isVisible())) {
        const ask = page.getByRole("button", { name: /Why did this fail\?|Explain this run/ });
        if (await ask.isVisible()) await ask.click();
      }
      await expect(summary).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000, intervals: [1_000] });
    await page.goto(issueUrl);

    // Test the suggested fix on the issue's runs: both were failing, both get fixed.
    await page.getByRole("button", { name: /Test this fix on 2 runs/ }).click();
    await page.waitForURL(/\/replays\/[0-9a-f-]{36}$/);
    const ship = page.getByTestId("ship-panel");
    await expect(ship.getByRole("heading", { name: "Ship this fix" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(ship.getByText(/Fixed\s*2\s*of 2 runs and broke none/)).toBeVisible();
    await expect(ship.getByLabel("Prompt change")).toContainText(FIXED_PROMPT);
    expect(systems.filter((s) => s === FIXED_PROMPT)).toHaveLength(2);

    await ship.getByRole("button", { name: "Ship this fix" }).click();
    await page.waitForURL(/\/issues\/[0-9a-f-]{36}#fixes$/);
    const fixes = page.getByTestId("fix-list");
    await expect(fixes.getByText("Proposed")).toBeVisible();
    await expect(fixes.getByText(/claude "apply AgentScope fix [0-9a-f-]{36}"/)).toBeVisible();

    // The regression dataset holds both runs.
    await fixes.getByRole("link", { name: "Regression dataset →" }).click();
    await page.waitForURL(/\/datasets\/[0-9a-f-]{36}/);
    await expect(page.getByText(/issue-[0-9a-f]{8}-regressions/).first()).toBeVisible();
    await expect(page.getByText("where is my order?").first()).toBeVisible();
    await expect(page.getByText("did my order ship?").first()).toBeVisible();

    // Mark it applied: the issue resolves and the fix shows on the Fixes tab.
    await page.goto(issueUrl);
    await page.getByLabel("PR link or note").fill("https://github.com/acme/api/pull/7");
    await page.getByRole("button", { name: "Mark applied" }).click();
    await expect(fixes.getByText("Applied", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reopen" })).toBeVisible();
    await page.goto("/issues/fixes");
    await expect(page.getByTestId("fix-list").getByText("Applied", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "https://github.com/acme/api/pull/7" }),
    ).toBeVisible();
  } finally {
    server.close();
  }
});
