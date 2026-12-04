import { type AgentScope, wrapOpenAI } from "@agentscope/sdk";
import OpenAI from "openai";
import { PRODUCTS } from "./catalog.ts";
import { mockOpenAI } from "./mock.ts";

export const OPENAI_MODEL = process.env.OPENAI_MODEL ?? "gpt-5-mini";
export const openaiLive = Boolean(process.env.OPENAI_API_KEY);

const SYSTEM =
  "You are a gear expert for an outdoor store. Answer in at most four sentences, recommend only " +
  `products from this catalog, and mention price and weight when relevant:\n${JSON.stringify(PRODUCTS)}`;

/** A2A-style message (the shape A2A uses: role, parts, metadata). */
export interface A2AMessage {
  role: "user" | "agent";
  parts: { kind: "text"; text: string }[];
  metadata?: Record<string, unknown>;
}

/**
 * The gear expert: a second agent on OpenAI, reached over HTTP like an A2A agent. It
 * continues the caller's trace from `message.metadata.traceparent`, so the concierge's
 * call and the expert's work show up as one trace in AgentScope.
 */
export function createExpert(scope: AgentScope) {
  const openai = wrapOpenAI(openaiLive ? new OpenAI() : mockOpenAI(), scope);
  return async (message: A2AMessage): Promise<A2AMessage> => {
    const question = message.parts.map((p) => p.text).join("\n");
    const text = await scope.trace(
      "gear-expert",
      { parent: message.metadata, input: { question }, tags: [openaiLive ? "live" : "mock"] },
      async () => {
        const res = await openai.chat.completions.create({
          model: OPENAI_MODEL,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: question },
          ],
        });
        return res.choices[0]?.message.content ?? "";
      },
    );
    return { role: "agent", parts: [{ kind: "text", text }] };
  };
}

/** Sends an A2A `message/send` request over HTTP (JSON-RPC) and returns the agent's reply. */
export function a2aClient(url: string) {
  return async (message: A2AMessage): Promise<A2AMessage> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message } }),
    });
    if (!res.ok) throw new Error(`gear expert returned ${res.status}`);
    return ((await res.json()) as { result: A2AMessage }).result;
  };
}
