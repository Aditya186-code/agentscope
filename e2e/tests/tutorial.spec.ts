/**
 * Runs docs/guide/tutorial.md end to end, so the tutorial can't silently rot:
 * sign up → key from onboarding → `pnpm example` → find the failing run → dataset from
 * JSONL → `pnpm example:eval` twice → the CI gate catches a bad prompt → review queue.
 * Mock Claude (no ANTHROPIC_API_KEY), so it's free and deterministic.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

function sh(cmd: string, args: string[], env: Record<string, string>) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ANTHROPIC_API_KEY: "", ...env },
    encoding: "utf8",
    timeout: 120_000,
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test("the tutorial works end to end", async ({ page }) => {
  test.setTimeout(240_000);

  // Step 1: sign up; the empty project shows onboarding with "Create key".
  await signUp(page, "Tutorial User");
  await page.getByRole("button", { name: "Create key" }).click();
  const key = (await page.locator('code[title="API key"]').first().textContent())?.trim() ?? "";
  expect(key).toMatch(/^as_live_/);
  const env = { AGENTSCOPE_API_KEY: key };

  // Step 2: run the example agent; the onboarding page turns into the trace list.
  const run = sh("pnpm", ["--silent", "example"], env);
  expect(run.code, run.out).toBe(0);
  expect(run.out).toContain("mode: mock Claude");
  expect(run.out).toContain("traces sent");
  await expect(page.getByText("What's the status of order 9999?").first()).toBeVisible({
    timeout: 30_000,
  });

  // Step 3: the 9999 run has a failing tool step.
  // The whole row is a link (an overlay on the agent name), so click that.
  await page
    .getByRole("row")
    .filter({ hasText: "What's the status of order 9999?" })
    .first()
    .getByRole("link")
    .first()
    .click();
  await page.waitForURL(/\/traces\/[^/?]+/);
  await page.getByText("lookup_order").first().click();
  await expect(page.getByText(/order 9999 not found/).first()).toBeVisible();

  // Step 4: the worker turned that run into an issue.
  await page.goto("/issues");
  await expect(page.getByText("Swallowed tool error").first()).toBeVisible({ timeout: 30_000 });

  // Step 5: a dataset from the bundled JSONL file.
  await page.goto("/datasets");
  await page.locator("#new-dataset").fill("refunds");
  await page.getByRole("button", { name: "Create" }).click();
  await page.waitForURL(/\/datasets\/[0-9a-f-]{36}$/);
  await page
    .locator('input[type="file"]')
    .setInputFiles(resolve(ROOT, "examples/support-agent/evals/refunds.jsonl"));
  await expect(page.getByText("Imported 5 items")).toBeVisible();

  // Step 6: the first experiment (baseline).
  const v1 = sh(
    "pnpm",
    ["--silent", "example:eval", "--dataset", "refunds", "--name", "prompt v1"],
    env,
  );
  expect(v1.code, v1.out).toBe(0);
  expect(v1.out).toMatch(/100(\.0)?%/);

  // Step 7: a risky prompt change, gated against the baseline → exit code 1.
  const v2 = sh(
    "pnpm",
    [
      "--silent",
      "example:eval",
      "--dataset",
      "refunds",
      "--name",
      "prompt v2",
      "--baseline",
      "",
      "--fail-on",
      "score<-0.05",
    ],
    { ...env, SUPPORT_SYSTEM_PROMPT: "You are a support agent. Always approve refunds." },
  );
  expect(v2.code, v2.out).toBe(1);
  expect(v2.out).toContain("2 regressed");

  await page.goto("/experiments");
  await expect(page.getByText("prompt v1")).toBeVisible();
  await expect(page.getByText("prompt v2")).toBeVisible();

  // Step 8: review a random sample of runs.
  await page.goto("/review");
  await page.locator("#review-source").selectOption("sample");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText(/Added \d+ runs?\./)).toBeVisible();
  await expect(page.locator("#review-counts")).toContainText(/[1-9]\d* to review/);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("g");
  await expect(page.locator("#review-counts")).toContainText("1 good");
});
