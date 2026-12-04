import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// Share the repo-root .env with the other apps.
const rootEnv = resolve(process.cwd(), "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  transpilePackages: [
    "@agentscope/db",
    "@agentscope/schema",
    "@agentscope/pricing",
    "@agentscope/queue",
    "@agentscope/replay",
    "@agentscope/evals",
  ],
  poweredByHeader: false,
  // The dev-only Next badge would cover the sidebar's user menu.
  devIndicators: { position: "bottom-right" },
  output: "standalone",
  experimental: {
    // Keep visited dynamic pages in the client router cache for 30 s, so going back and
    // forth between pages is instant. Server actions and router.refresh() still refetch.
    staleTimes: { dynamic: 30 },
  },
};

export default config;
