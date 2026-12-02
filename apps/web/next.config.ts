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
  output: "standalone",
};

export default config;
