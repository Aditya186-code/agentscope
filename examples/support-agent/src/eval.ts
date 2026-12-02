/**
 * Runs the support agent over a dataset, scores every answer and uploads the
 * results as an experiment (a preview of `agentscope eval run`, week 6).
 *
 *   pnpm example:eval --dataset refunds --name "prompt v1"
 *   pnpm example:eval --dataset refunds --name "prompt v2" --system "Be empathetic. …"
 *
 * Scorers: `contains` (answer includes the expected text, case-insensitive) and,
 * with ANTHROPIC_API_KEY set, an LLM judge with a support-quality rubric.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { type Judge, runExperiment, summarize } from "@agentscope/evals";
import type { ScorerConfig } from "@agentscope/schema";
import { AgentScope, redactKeys } from "@agentscope/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { createAgent, live, SYSTEM } from "./agent.ts";

const { values: args } = parseArgs({
  options: {
    dataset: { type: "string" },
    name: { type: "string" },
    system: { type: "string" },
    concurrency: { type: "string", default: "4" },
  },
});
if (!args.dataset) {
  console.error('usage: pnpm example:eval --dataset <name> [--name "prompt v2"] [--system "..."]');
  process.exit(1);
}

const endpoint = (process.env.AGENTSCOPE_ENDPOINT ?? "http://localhost:4000").replace(/\/$/, "");
const apiKey = process.env.AGENTSCOPE_API_KEY;
if (!apiKey) throw new Error("Set AGENTSCOPE_API_KEY (see .env)");
const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json" };

const res = await fetch(`${endpoint}/v1/datasets/${encodeURIComponent(args.dataset)}`, { headers });
if (!res.ok) throw new Error(`dataset "${args.dataset}": ${res.status} ${await res.text()}`);
const dataset = (await res.json()) as {
  id: string;
  name: string;
  items: { id: string; input: unknown; expected: unknown }[];
};
console.log(
  `dataset "${dataset.name}": ${dataset.items.length} items · ${live ? "live Claude" : "mock Claude"}`,
);

const scorers: ScorerConfig[] = [{ type: "contains", name: "mentions expected", ignoreCase: true }];
let judge: Judge | undefined;
if (live) {
  const client = new Anthropic();
  scorers.push({
    type: "llm_judge",
    name: "support quality",
    rubric:
      "The answer resolves the customer's question accurately, never promises a refund the policy " +
      "doesn't allow, is polite, and is at most two sentences.",
  });
  judge = async ({ model, system, prompt }) => {
    const msg = await client.messages.create({
      model,
      max_tokens: 1024,
      system,
      messages: [{ role: "user", content: prompt }],
    });
    return msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  };
}

const scope = new AgentScope({ redact: redactKeys() });
const name = args.name ?? `run ${new Date().toISOString().slice(0, 16)}`;
const answer = createAgent(scope, { system: args.system ?? SYSTEM, tags: ["eval", name] });
const question = (input: unknown) =>
  typeof input === "string"
    ? input
    : String((input as { question?: unknown })?.question ?? JSON.stringify(input));

const results = await runExperiment({
  items: dataset.items,
  scorers,
  judge,
  concurrency: Number(args.concurrency),
  task: async (input, _item, meta) => {
    const { reply, traceId } = await answer(question(input), "eval");
    meta.traceId = traceId;
    return reply;
  },
  onResult: (_r, done, total) => process.stdout.write(`\r  ${done}/${total}`),
});
await scope.flush();

const git = (cmd: string) => {
  try {
    return (
      execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim() || undefined
    );
  } catch {
    return undefined;
  }
};
const id = randomUUID();
const upload = await fetch(`${endpoint}/v1/experiments`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    id,
    name,
    datasetId: dataset.id,
    gitSha: git("git rev-parse HEAD"),
    branch: git("git rev-parse --abbrev-ref HEAD"),
    scorers,
    metadata: { system: (args.system ?? SYSTEM).slice(0, 1000) },
    results,
  }),
});
if (upload.status !== 202)
  throw new Error(`upload failed: ${upload.status} ${await upload.text()}`);

const s = summarize(results);
console.log(`\n  ${name}: overall ${s.overall == null ? "—" : `${Math.round(s.overall * 100)}%`}`);
for (const [k, v] of Object.entries(s.scores)) console.log(`    ${k}: ${Math.round(v * 100)}%`);
console.log(`  → http://localhost:3000/experiments/${id}`);
