import { execSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Judge } from "@agentscope/evals";
import Anthropic from "@anthropic-ai/sdk";
import { readFetch, serveStdio } from "./mcp.ts";
import { type EvalModule, runEval } from "./run.ts";
import { installSkill } from "./skill.ts";

const HELP = `agentscope eval run --dataset <name> --entry <file.ts> [options]

Runs your agent over a dataset, scores every output, uploads an experiment and
(optionally) compares it with a baseline and fails CI on regressions.

  --dataset <name>      dataset name in your AgentScope project (required)
  --entry <file>        module exporting \`default async (input, {expected}) => output\`
                        and optionally \`scorers\` (array) and \`judge\` (required)
  --name <name>         experiment name (default: <branch>@<sha>)
  --concurrency <n>     parallel items (default 5)
  --baseline [branch]   compare with the newest experiment on that branch (e.g. main)
  --fail-on <rules>     e.g. "score<-0.05,cost>+20%,errors>0" (exit 1 when broken)
  --summary <file.md>   write a PR-comment summary (markdown)
  --json <file>         write full results as JSON
  --no-upload           don't upload the experiment

agentscope mcp        MCP server (stdio) for Claude Code / Cursor: issues, traces, spans,
                      sessions. Env: AGENTSCOPE_API_KEY (read-only key), AGENTSCOPE_URL
                      (dashboard, default http://localhost:3000).

agentscope skill install [--user]
                      add the AgentScope skill for Claude Code to ./.claude/skills
                      (or ~/.claude/skills with --user). Pair it with the MCP server.

Env: AGENTSCOPE_API_KEY (required), AGENTSCOPE_ENDPOINT (default http://localhost:4000),
     AGENTSCOPE_APP_URL (dashboard links, default http://localhost:3000),
     ANTHROPIC_API_KEY (for llm_judge scorers).`;

function git(cmd: string): string | undefined {
  try {
    return (
      execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim() || undefined
    );
  } catch {
    return undefined;
  }
}

function claudeJudge(): Judge | undefined {
  if (!process.env.ANTHROPIC_API_KEY) return undefined;
  const client = new Anthropic();
  return async ({ model, system, prompt }) => {
    const msg = await client.messages.create({
      model,
      max_tokens: 1024,
      system,
      messages: [{ role: "user", content: prompt }],
    });
    return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  };
}

async function main(argv: string[]): Promise<number> {
  const [cmd, sub, ...rest] = argv;
  if (cmd === "mcp") {
    const key = process.env.AGENTSCOPE_API_KEY;
    if (!key) {
      console.error("AGENTSCOPE_API_KEY is not set (use a read-only key from Settings → API keys)");
      return 2;
    }
    await serveStdio(readFetch(process.env.AGENTSCOPE_URL ?? "http://localhost:3000", key));
    return 0;
  }
  if (cmd === "skill" && sub === "install") {
    const path = await installSkill({ user: rest.includes("--user") });
    console.log(`Installed the AgentScope skill → ${path}`);
    return 0;
  }
  if (cmd !== "eval" || sub !== "run") {
    console.log(HELP);
    return cmd === "--help" || cmd === "-h" || !cmd ? 0 : 2;
  }
  const { values: a } = parseArgs({
    args: rest,
    allowNegative: true,
    options: {
      dataset: { type: "string" },
      entry: { type: "string" },
      name: { type: "string" },
      concurrency: { type: "string" },
      baseline: { type: "string" },
      "fail-on": { type: "string" },
      summary: { type: "string" },
      json: { type: "string" },
      upload: { type: "boolean", default: true },
      help: { type: "boolean" },
    },
  });
  if (a.help || !a.dataset || !a.entry) {
    console.log(HELP);
    return a.help ? 0 : 2;
  }
  const apiKey = process.env.AGENTSCOPE_API_KEY;
  if (!apiKey) {
    console.error("AGENTSCOPE_API_KEY is not set");
    return 2;
  }
  const entry = resolve(a.entry);
  const tty = process.stdout.isTTY;
  const out = await runEval(
    {
      dataset: a.dataset,
      entry: a.entry,
      name: a.name,
      concurrency: a.concurrency ? Number(a.concurrency) : undefined,
      baseline: a.baseline,
      failOn: a["fail-on"],
      summary: a.summary,
      json: a.json,
      upload: a.upload,
      endpoint: process.env.AGENTSCOPE_ENDPOINT ?? "http://localhost:4000",
      apiKey,
      appUrl: process.env.AGENTSCOPE_APP_URL ?? "http://localhost:3000",
    },
    {
      importEntry: async () => (await import(pathToFileURL(entry).href)) as EvalModule,
      git: {
        sha: process.env.GITHUB_SHA ?? git("git rev-parse HEAD"),
        // In a PR, GITHUB_HEAD_REF is the branch; HEAD is a detached merge commit.
        branch:
          process.env.GITHUB_HEAD_REF ||
          process.env.GITHUB_REF_NAME ||
          git("git rev-parse --abbrev-ref HEAD"),
      },
      writeFile: (p, t) => writeFile(p, t),
      log: (l) => console.log(l),
      progress: (d, t) => {
        if (tty) process.stdout.write(`\r  ${d}/${t}${d === t ? "\n" : ""}`);
      },
      defaultJudge: claudeJudge,
    },
  );
  return out.exitCode;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`✗ ${err instanceof Error ? err.message : err}`);
    process.exit(2);
  },
);
