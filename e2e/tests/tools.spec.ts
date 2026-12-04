import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

const hex = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");

/** One Claude Code prompt over OTLP: a failing MCP call, a skill and a sub-agent. */
async function sendClaudeCodeRun(key: string) {
  const traceId = hex(32);
  const root = hex(16);
  const t0 = Date.now() - 60_000;
  const ns = (ms: number) => String(BigInt(t0 + ms) * 1_000_000n);
  const kv = (key: string, v: string | boolean) => ({
    key,
    value: typeof v === "boolean" ? { boolValue: v } : { stringValue: v },
  });
  const tool = (name: string, attrs: ReturnType<typeof kv>[], fail?: string) => {
    const id = hex(16);
    return [
      {
        traceId,
        spanId: id,
        parentSpanId: root,
        name: "claude_code.tool",
        startTimeUnixNano: ns(100),
        endTimeUnixNano: ns(900),
        attributes: [kv("tool_name", name), ...attrs],
      },
      {
        traceId,
        spanId: hex(16),
        parentSpanId: id,
        name: "claude_code.tool.execution",
        startTimeUnixNano: ns(200),
        endTimeUnixNano: ns(800),
        attributes: [kv("success", !fail), ...(fail ? [kv("error", fail)] : [])],
      },
    ];
  };
  const spans = [
    {
      traceId,
      spanId: root,
      name: "claude_code.interaction",
      startTimeUnixNano: ns(0),
      endTimeUnixNano: ns(1000),
      attributes: [kv("user_prompt", "open a ticket for the outage")],
    },
    ...tool("mcp__sentry__search_issues", [], "MCP error -32001: Request timed out"),
    ...tool("Skill", [kv("skill_name", "pr-review")]),
    ...tool("Agent", [kv("subagent_type", "Explore")]),
  ];
  const res = await fetch(`${INGEST}/v1/traces`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      resourceSpans: [
        {
          resource: { attributes: [kv("service.name", "claude-code")] },
          scopeSpans: [{ spans }],
        },
      ],
    }),
  });
  expect(res.status).toBe(200);
}

test("Tools page groups skills, sub-agents and MCP servers and links to failed runs", async ({
  page,
}) => {
  await signUp(page);
  const key = await createKey(page);
  await sendClaudeCodeRun(key);

  await expect(async () => {
    await page.goto("/tools");
    await expect(page.getByRole("link", { name: "sentry", exact: true })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 20_000 });

  await expect(page.getByRole("link", { name: "pr-review", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Explore", exact: true })).toBeVisible();
  await expect(page.getByText("MCP error -32001: Request timed out")).toBeVisible();
  await expect(page.getByTestId("tools-summary")).toContainText("1 failed");

  // Kind filter
  await page.getByRole("link", { name: /^Skills/ }).click();
  await expect(page).toHaveURL(/kind=skill/);
  await expect(page.getByRole("link", { name: "sentry", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "pr-review", exact: true })).toBeVisible();

  // Failure rate → the failed runs, with the filter in the query bar
  await page.goto("/tools?kind=mcp");
  await page.getByTitle(/1 of 1 calls failed/).click();
  await expect(page).toHaveURL(/component=mcp%3Asentry/);
  await expect(page).toHaveURL(/status=error/);
  await expect(page.locator("#trace-search")).toHaveValue(/mcp:sentry/);
  await expect(page.getByText("open a ticket for the outage")).toBeVisible();
});
