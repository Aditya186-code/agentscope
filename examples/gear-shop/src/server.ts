/**
 * Trailhead Gear: a small real app traced with AgentScope.
 *
 *   pnpm example:shop          → http://localhost:3200
 *
 * Claude (store assistant, tools) + OpenAI (gear expert, reached over A2A-style HTTP).
 * Without ANTHROPIC_API_KEY / OPENAI_API_KEY each side runs a scripted mock.
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { AgentScope, redactKeys } from "@agentscope/sdk";
import { CLAUDE_MODEL, claudeLive, createConcierge } from "./concierge.ts";
import { type A2AMessage, a2aClient, createExpert, OPENAI_MODEL, openaiLive } from "./expert.ts";

const PORT = Number(process.env.SHOP_PORT ?? 3200);
const APP_URL = process.env.AGENTSCOPE_APP_URL ?? "http://localhost:3000";
const INGEST = process.env.AGENTSCOPE_ENDPOINT ?? "http://localhost:4000";

const scope = new AgentScope({ redact: redactKeys() });
const concierge = createConcierge(scope, a2aClient(`http://localhost:${PORT}/a2a`));
const expert = createExpert(scope);

const page = readFileSync(new URL("./page.html", import.meta.url), "utf8").replace(
  "__CONFIG__",
  JSON.stringify({
    appUrl: APP_URL,
    ingest: INGEST,
    // A *feedback* key is public by design: it can only send ratings (Settings → API keys).
    feedbackKey: process.env.AGENTSCOPE_FEEDBACK_KEY ?? "",
    claude: claudeLive ? CLAUDE_MODEL : "mock",
    openai: openaiLive ? OPENAI_MODEL : "mock",
  }).replace(/</g, "\\u003c"),
);

async function body<T>(req: IncomingMessage): Promise<T> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw new Error("body too large");
  }
  return JSON.parse(raw || "{}") as T;
}

const json = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
};

const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .slice(0, max)
    .trim();

createServer(async (req, res) => {
  try {
    if (req.method === "GET" && (req.url === "/" || req.url?.startsWith("/?"))) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(page);
    }
    if (req.method === "POST" && req.url === "/api/chat") {
      const b = await body<{ message?: string; sessionId?: string; userId?: string }>(req);
      const message = clean(b.message, 2000);
      if (!message) return json(res, 400, { error: "empty message" });
      const out = await concierge.chat(
        message,
        clean(b.sessionId, 100) || "anon-session",
        clean(b.userId, 100) || "guest",
      );
      return json(res, 200, out);
    }
    if (req.method === "POST" && req.url === "/api/reset") {
      concierge.reset(clean((await body<{ sessionId?: string }>(req)).sessionId, 100));
      return json(res, 200, { ok: true });
    }
    // The gear expert's A2A endpoint (JSON-RPC "message/send").
    if (req.method === "POST" && req.url === "/a2a") {
      const b = await body<{ id?: unknown; params?: { message?: A2AMessage } }>(req);
      if (!b.params?.message?.parts) return json(res, 400, { error: "no message" });
      return json(res, 200, {
        jsonrpc: "2.0",
        id: b.id ?? null,
        result: await expert(b.params.message),
      });
    }
    json(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    json(res, 500, { error: err instanceof Error ? err.message : "error" });
  }
}).listen(PORT, () => {
  console.log(`Trailhead Gear → http://localhost:${PORT}`);
  console.log(`  Claude: ${claudeLive ? CLAUDE_MODEL : "mock (set ANTHROPIC_API_KEY)"}`);
  console.log(`  OpenAI: ${openaiLive ? OPENAI_MODEL : "mock (set OPENAI_API_KEY)"}`);
  console.log(`  Traces: ${APP_URL}/traces`);
  if (!scope.enabled) console.log("  ! AGENTSCOPE_API_KEY is not set: nothing will be traced");
});

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => void scope.flush().finally(() => process.exit(0)));
