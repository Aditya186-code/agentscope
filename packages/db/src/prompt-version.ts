import { createHash } from "node:crypto";

/** Span attribute holding the prompt version (set by us, or by the user to name it). */
export const PROMPT_VERSION_ATTR = "prompt.version";

type O = Record<string, unknown>;
const isObj = (v: unknown): v is O => !!v && typeof v === "object" && !Array.isArray(v);

/** Text of a string or a content-block array. */
function text(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v))
    return v.map((b) => (isObj(b) && typeof b.text === "string" ? b.text : "")).join("\n");
  return "";
}

/** Tool definitions without volatile bits (order kept: it changes model behavior). */
function tools(v: unknown): unknown[] {
  if (!Array.isArray(v)) return [];
  return v.map((t) => {
    if (!isObj(t)) return t;
    const fn = isObj(t.function) ? t.function : t; // OpenAI chat nests under `function`
    return {
      name: fn.name,
      description: fn.description,
      schema: fn.input_schema ?? fn.parameters,
    };
  });
}

/**
 * The parts of an LLM request that make up "the prompt": system prompt (Anthropic `system`,
 * OpenAI system/developer messages, Responses `instructions`) and tool definitions.
 * Conversation messages are excluded: they change every call. Null when there's neither.
 */
export function promptSignature(input: unknown): string | null {
  if (!isObj(input)) return null;
  const system: string[] = [];
  if (input.system !== undefined) system.push(text(input.system));
  if (typeof input.instructions === "string") system.push(input.instructions);
  if (Array.isArray(input.messages))
    for (const m of input.messages)
      if (isObj(m) && (m.role === "system" || m.role === "developer")) system.push(text(m.content));
  const t = tools(input.tools);
  const sys = system.join("\n").trim();
  if (!sys && t.length === 0) return null;
  return JSON.stringify({ system: sys, tools: t });
}

/** Short stable id for a prompt version (8 hex chars of SHA-256). */
export function promptVersion(input: unknown): string | null {
  const sig = promptSignature(input);
  return sig ? createHash("sha256").update(sig).digest("hex").slice(0, 8) : null;
}
