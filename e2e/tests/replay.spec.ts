import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp, waitForTrace } from "./helpers";

/**
 * A tiny fake of the Anthropic Messages API (streaming), so replay runs end to end
 * without a real key. First call → asks for lookup_order; once it sees the tool
 * result → answers. Records the system prompts it was sent.
 */
function fakeAnthropic() {
  const systems: string[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const r = JSON.parse(body || "{}");
      systems.push(typeof r.system === "string" ? r.system : JSON.stringify(r.system));
      const last = r.messages?.at(-1);
      const sawResult =
        Array.isArray(last?.content) &&
        last.content.some((b: { type: string }) => b.type === "tool_result");
      // "Why did this fail?": answer with the report_cause tool, blaming the first llm span.
      const llmSpan = r.tools?.some((t: { name?: string }) => t.name === "report_cause")
        ? /\[span (\S+)\] llm/.exec(String(last?.content))?.[1]
        : undefined;
      const block = llmSpan
        ? {
            start: { type: "tool_use", id: "toolu_why", name: "report_cause", input: {} },
            delta: {
              type: "input_json_delta",
              partial_json: JSON.stringify({
                summary: "The agent looked up an order that doesn't exist.",
                culprit_span_id: llmSpan,
                cause: "The prompt doesn't tell it to ask for the order number first.",
                confidence: "high",
                fix: {
                  kind: "system_prompt",
                  description: "Ask for the order number before looking it up.",
                  replay_span_id: llmSpan,
                  new_system_prompt: "Be brief. Ask for the order number first.",
                },
              }),
            },
          }
        : sawResult
          ? {
              start: { type: "text", text: "" },
              delta: { type: "text_delta", text: "Replayed: it shipped yesterday." },
            }
          : {
              start: { type: "tool_use", id: "toolu_fake1", name: "lookup_order", input: {} },
              delta: { type: "input_json_delta", partial_json: '{"orderId":"9999"}' },
            };
      const events: [string, unknown][] = [
        [
          "message_start",
          {
            type: "message_start",
            message: {
              id: "msg_fake",
              type: "message",
              role: "assistant",
              model: r.model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 50, output_tokens: 1 },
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
            delta: { stop_reason: sawResult ? "end_turn" : "tool_use", stop_sequence: null },
            usage: { output_tokens: 12 },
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

/** Original run: llm asks for lookup_order → tool → llm answers. Full requests recorded. */
async function sendAgentTrace(key: string) {
  const id = `e2e-replay-${Date.now()}`;
  const t = Date.now() - 5000;
  const iso = (ms: number) => new Date(t + ms).toISOString();
  const ask = { role: "user", content: "Where is order 9999?" };
  const toolUse = {
    type: "tool_use",
    id: "toolu_1",
    name: "lookup_order",
    input: { orderId: "9999" },
  };
  const toolResult = {
    type: "tool_result",
    tool_use_id: "toolu_1",
    content: '{"status":"shipped"}',
  };
  const base = { model: "claude-opus-5-5", max_tokens: 1024, system: "Be brief." };
  const span = (o: Record<string, unknown>) => ({
    type: "span-start",
    span: { traceId: id, tags: [], attributes: {}, ...o },
  });
  const end = (o: Record<string, unknown>) => ({
    type: "span-end",
    span: { traceId: id, status: "ok", ...o },
  });
  const batch = [
    span({
      id: `${id}-root`,
      name: "e2e-replayable",
      type: "agent",
      startTime: iso(0),
      input: { question: ask.content },
    }),
    span({
      id: `${id}-l1`,
      parentId: `${id}-root`,
      name: "anthropic.messages.create",
      type: "llm",
      model: base.model,
      startTime: iso(10),
      input: { ...base, messages: [ask] },
    }),
    end({
      id: `${id}-l1`,
      endTime: iso(500),
      model: base.model,
      output: { content: [toolUse], stop_reason: "tool_use" },
      usage: { promptTokens: 100, completionTokens: 20 },
    }),
    span({
      id: `${id}-tool`,
      parentId: `${id}-root`,
      name: "lookup_order",
      type: "tool",
      startTime: iso(510),
      input: { orderId: "9999" },
    }),
    end({ id: `${id}-tool`, endTime: iso(600), output: { status: "shipped" } }),
    span({
      id: `${id}-l2`,
      parentId: `${id}-root`,
      name: "anthropic.messages.create",
      type: "llm",
      model: base.model,
      startTime: iso(610),
      input: {
        ...base,
        messages: [
          ask,
          { role: "assistant", content: [toolUse] },
          { role: "user", content: [toolResult] },
        ],
      },
    }),
    end({
      id: `${id}-l2`,
      endTime: iso(1200),
      model: base.model,
      output: { content: [{ type: "text", text: "It shipped." }], stop_reason: "end_turn" },
      usage: { promptTokens: 150, completionTokens: 10 },
    }),
    end({ id: `${id}-root`, endTime: iso(1300), output: "It shipped." }),
  ];
  const res = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ batch }),
  });
  expect(res.status).toBe(202);
}

test("replay from an LLM step with an edited prompt, then compare", async ({ page }) => {
  const { server, systems } = fakeAnthropic();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    await signUp(page);
    const key = await createKey(page);

    // Point this project's Anthropic key at the fake API.
    await page.goto("/settings?tab=provider");
    await page.fill("#provider-key", "sk-ant-e2e-fake-key");
    await page.fill("#provider-base-url", `http://localhost:${port}`);
    await page.getByRole("button", { name: "Save key" }).click();
    await expect(page.getByText(/•+\s*-key/)).toBeVisible();

    await sendAgentTrace(key);
    await waitForTrace(page, "e2e-replayable");
    await page.locator("tbody tr[data-row]", { hasText: "e2e-replayable" }).click();
    await page.waitForURL(/\/traces\/e2e-replay-/);

    // First LLM call → Replay from here.
    await page.getByText("claude-opus-5-5").first().click();
    await page.getByRole("button", { name: /Replay from here/ }).click();
    const dialog = page.getByRole("dialog", { name: "Replay from this step" });
    await expect(dialog.locator("#replay-system")).toHaveValue("Be brief.");
    await dialog.locator("#replay-system").fill("Be brief and friendly.");
    await dialog.getByRole("button", { name: "Replay with changes" }).click();

    await page.waitForURL(/\/compare\?/);
    await expect(page.getByText("Completed")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Replayed: it shipped yesterday.").first()).toBeVisible();
    await expect(page.getByText("recorded result")).toBeVisible();
    expect(systems).toContain("Be brief and friendly.");

    // The replay trace links back to the comparison.
    await page.getByRole("link", { name: "Replay trace" }).click();
    await expect(page.getByRole("link", { name: /Compare with original/ })).toBeVisible();
  } finally {
    server.close();
  }
});

test("why did this fail: Claude points at the step, replay opens with the fix", async ({
  page,
}) => {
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

    await sendAgentTrace(key);
    await waitForTrace(page, "e2e-replayable");
    await page.locator("tbody tr[data-row]", { hasText: "e2e-replayable" }).click();
    await page.waitForURL(/\/traces\/e2e-replay-/);

    // Click (not the "w" shortcut): a keypress before hydration finishes is lost under load.
    await page.getByRole("button", { name: /Why did this fail\?|Explain this run/ }).click();
    await expect(page.getByText("The agent looked up an order that doesn't exist.")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("high confidence")).toBeVisible();
    await page.getByRole("button", { name: "Replay with this fix" }).click();
    const dialog = page.getByRole("dialog", { name: "Replay from this step" });
    await expect(dialog.locator("#replay-system")).toHaveValue(
      "Be brief. Ask for the order number first.",
    );
    await dialog.getByRole("button", { name: "Replay with changes" }).click();
    await page.waitForURL(/\/compare\?/);
    await expect(page.getByText("Completed")).toBeVisible({ timeout: 20_000 });
    expect(systems).toContain("Be brief. Ask for the order number first.");
  } finally {
    server.close();
  }
});
