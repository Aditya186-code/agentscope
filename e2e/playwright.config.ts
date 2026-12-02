import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

process.loadEnvFile?.("../.env");

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const chrome = [
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find(existsSync);

/**
 * Critical flows only (CLAUDE.md: Playwright for critical UI). Runs against
 * `pnpm dev` (started for you if it isn't running). Test users are named
 * e2e-*@agentscope.local and deleted in global teardown.
 */
export default defineConfig({
  testDir: "tests",
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  globalTeardown: "./teardown.ts",
  use: {
    baseURL: BASE,
    viewport: { width: 1360, height: 860 },
    launchOptions: chrome ? { executablePath: chrome } : {},
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm --dir .. dev",
    url: `${BASE}/login`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
