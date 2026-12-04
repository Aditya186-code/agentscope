import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { INGEST, sendTrace, signUp, waitForTrace } from "./helpers";

const APP = process.env.E2E_BASE_URL ?? "http://localhost:3000";

async function createReadKey(page: import("@playwright/test").Page) {
  await page.goto("/settings", { waitUntil: "networkidle" }); // panels are lazy: let them hydrate before typing
  await page.fill("#key-name", "mcp");
  await page.selectOption("#key-scope", "read");
  await page.getByRole("button", { name: "Create key" }).click();
  await expect(page.getByText(/Read-only key "mcp" created/)).toBeVisible();
  const key = (await page.locator('code[title="API key"]').textContent())?.trim() ?? "";
  expect(key).toMatch(/^as_live_/);
  await page.getByRole("button", { name: "I've saved it" }).click();
  return key;
}

/** Starts `agentscope mcp`, sends JSON-RPC lines, collects the responses by id. */
async function mcpSession(key: string, messages: object[]) {
  const child = spawn(
    "node",
    [fileURLToPath(new URL("../../packages/cli/bin/agentscope.mjs", import.meta.url)), "mcp"],
    {
      env: { ...process.env, AGENTSCOPE_API_KEY: key, AGENTSCOPE_URL: APP },
    },
  );
  const out: Record<number, { result?: { content?: { text: string }[] } }> = {};
  let buf = "";
  const want = messages.filter((m) => "id" in m).length;
  const done = new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error(`mcp timeout: ${buf}`)), 20_000);
    child.stdout.on("data", (c) => {
      buf += c;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const l of lines) {
        const r = JSON.parse(l); // stdout must be pure JSON-RPC
        out[r.id] = r;
      }
      if (Object.keys(out).length >= want) {
        clearTimeout(timer);
        ok();
      }
    });
  });
  for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  await done;
  child.kill();
  return out;
}

test("read-only key: read API + MCP server; scopes don't cross", async ({ page }) => {
  await signUp(page);
  await page.goto("/settings", { waitUntil: "networkidle" }); // panels are lazy: let them hydrate before typing
  await page.fill("#key-name", "ingest");
  await page.getByRole("button", { name: "Create key" }).click();
  const ingestKey = (await page.locator('code[title="API key"]').textContent())?.trim() ?? "";
  await page.getByRole("button", { name: "I've saved it" }).click();
  const readKey = await createReadKey(page);
  await expect(page.getByRole("cell", { name: "read-only" })).toBeVisible();

  const traceId = await sendTrace(ingestKey, { name: "e2e-readable" });
  await waitForTrace(page, "e2e-readable");

  const api = (path: string, key: string) =>
    fetch(`${APP}${path}`, { headers: { authorization: `Bearer ${key}` } });
  // Scopes don't cross: ingest key can't read, read key can't ingest.
  expect((await api("/api/v1/traces", ingestKey)).status).toBe(401);
  const ingestWithRead = await fetch(`${INGEST}/v1/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${readKey}` },
    body: JSON.stringify({ batch: [] }),
  });
  expect(ingestWithRead.status).toBe(401);

  const list = await (await api("/api/v1/traces?name=e2e-readable", readKey)).json();
  expect(list.traces.map((t: { traceId: string }) => t.traceId)).toEqual([traceId]);
  const trace = await (await api(`/api/v1/traces/${traceId}`, readKey)).json();
  expect(trace.spans.length).toBeGreaterThan(1);
  expect((await api("/api/v1/traces/nope", readKey)).status).toBe(404);

  const r = await mcpSession(readKey, [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "list_traces", arguments: { name: "e2e-readable" } },
    },
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_trace", arguments: { traceId } },
    },
  ]);
  expect(r[2]?.result?.content?.[0]?.text).toContain(traceId);
  expect(r[3]?.result?.content?.[0]?.text).toMatch(/- \[.+\] agent e2e-readable/);
});
