import { expect, test } from "@playwright/test";
import { createKey, INGEST, signUp } from "./helpers";

const hex = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
const kv = (key: string, v: string | number) => ({
  key,
  value: typeof v === "number" ? { intValue: String(v) } : { stringValue: v },
});

/** One Claude Code prompt from `email` in `repo`, with one LLM call. */
function prompt(email: string, repo: string, agoMs: number) {
  const traceId = hex(32);
  const root = hex(16);
  const t0 = Date.now() - agoMs;
  const ns = (ms: number) => String(BigInt(t0 + ms) * 1_000_000n);
  return {
    resource: {
      attributes: [
        kv("service.name", "claude-code"),
        kv("user.email", email),
        kv("vcs.owner.name", "acme"),
        kv("vcs.repository.name", repo),
      ],
    },
    scopeSpans: [
      {
        spans: [
          {
            traceId,
            spanId: root,
            name: "claude_code.interaction",
            startTimeUnixNano: ns(0),
            endTimeUnixNano: ns(5000),
            attributes: [kv("session.id", `s-${email}`)],
          },
          {
            traceId,
            spanId: hex(16),
            parentSpanId: root,
            name: "claude_code.llm_request",
            startTimeUnixNano: ns(100),
            endTimeUnixNano: ns(2000),
            attributes: [
              kv("model", "claude-opus-5-5"),
              kv("gen_ai.request.model", "claude-opus-5-5"),
              kv("input_tokens", 1000),
              kv("output_tokens", 200),
            ],
          },
        ],
      },
    ],
  };
}

test("Claude Code page: spend, developers and repos from Claude Code's own traces", async ({
  page,
}) => {
  await signUp(page);
  await page.goto("/claude-code");
  await expect(page.getByText("No Claude Code runs in this window")).toBeVisible();
  await expect(page.getByTitle("Claude Code environment")).toContainText(
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  );

  const key = await createKey(page);
  const res = await fetch(`${INGEST}/v1/traces`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      resourceSpans: [
        prompt("maya@acme.dev", "billing-api", 60_000),
        prompt("maya@acme.dev", "billing-api", 50_000),
        prompt("sam@acme.dev", "web-app", 40_000),
      ],
    }),
  });
  expect(res.status).toBe(200);

  await expect(async () => {
    await page.goto("/claude-code");
    await expect(page.getByTestId("cc-developers")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });

  const devs = page.getByTestId("cc-developers");
  await expect(devs.getByRole("link", { name: "maya@acme.dev" })).toBeVisible();
  await expect(devs.getByRole("link", { name: "sam@acme.dev" })).toBeVisible();
  await expect(
    page.getByTestId("cc-repos").getByRole("link", { name: "acme/billing-api" }),
  ).toBeVisible();
  await expect(page.getByText("claude-opus-5-5")).toBeVisible();

  // A developer opens their runs in Traces.
  await devs.getByRole("link", { name: "maya@acme.dev" }).click();
  await expect(page).toHaveURL(/user=maya%40acme.dev/);
  await expect(page.locator("#trace-search")).toHaveValue(/user:maya@acme.dev/);
});
