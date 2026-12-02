/**
 * Replay engine (docs/PLAN.md §6). Re-runs a recorded LLM step with edits, then
 * keeps the agent loop going: when the model calls a tool with the same name +
 * arguments as the original run, the recorded result is returned (we can't run
 * the user's tools); a call the original run never made stops the replay as
 * "diverged". Pure logic: the model call is injected, so it's testable offline.
 */

export interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  [k: string]: unknown;
}

export interface Message {
  role: "user" | "assistant";
  content: string | ContentBlock[];
}

/** What a Messages API call returns (only the fields replay uses). */
export interface ModelResponse {
  model?: string;
  content: ContentBlock[];
  stop_reason: string | null;
  usage?: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  };
}

export type Request = Record<string, unknown> & { messages?: Message[]; model?: string };

export interface ToolRecording {
  content: unknown;
  isError: boolean;
}

export type ReplayStep =
  | {
      kind: "llm";
      request: Request;
      response?: ModelResponse;
      error?: string;
      startedAt: number;
      endedAt: number;
    }
  | {
      kind: "tool";
      name: string;
      input: unknown;
      /** False when the original run never made this call (divergence). */
      matched: boolean;
      result?: ToolRecording;
      startedAt: number;
      endedAt: number;
    };

export type ReplayStatus = "completed" | "diverged" | "max_turns" | "error";

export interface ReplayResult {
  status: ReplayStatus;
  steps: ReplayStep[];
  /** Final assistant text when completed. */
  output?: string;
  /** Human-readable reason for diverged/max_turns/error. */
  reason?: string;
}

/** Canonical JSON: object keys sorted, so {a,b} and {b,a} match. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`;
}

export const toolKey = (name: string, input: unknown) =>
  `${name}\u0000${stableStringify(input ?? {})}`;

const blocks = (c: Message["content"]): ContentBlock[] =>
  typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? c : [];

/**
 * Builds name+args → recorded results from the original run.
 * Primary source: tool_use / tool_result pairs inside the recorded LLM requests
 * (exactly what the model saw). Fallback: tool spans, for calls whose result
 * never reached a later LLM request.
 */
export function recordedToolResults(
  llmRequests: Request[],
  toolSpans: Array<{ name: string; input: unknown; output: unknown; error?: string | null }> = [],
): Map<string, ToolRecording[]> {
  const map = new Map<string, ToolRecording[]>();
  const push = (key: string, rec: ToolRecording) => {
    const list = map.get(key) ?? [];
    list.push(rec);
    map.set(key, list);
  };
  const seen = new Set<string>();
  for (const req of llmRequests) {
    const uses = new Map<string, { name: string; input: unknown }>();
    for (const m of req.messages ?? []) {
      for (const b of blocks(m.content)) {
        if (m.role === "assistant" && b.type === "tool_use" && b.id && b.name)
          uses.set(b.id, { name: b.name, input: b.input });
        if (m.role === "user" && b.type === "tool_result" && b.tool_use_id) {
          const use = uses.get(b.tool_use_id);
          if (!use || seen.has(b.tool_use_id)) continue;
          seen.add(b.tool_use_id);
          push(toolKey(use.name, use.input), {
            content: b.content ?? "",
            isError: Boolean(b.is_error),
          });
        }
      }
    }
  }
  for (const s of toolSpans) {
    const key = toolKey(s.name, s.input);
    if (map.has(key)) continue;
    push(
      key,
      s.error
        ? { content: s.error.split("\n")[0] ?? s.error, isError: true }
        : {
            content: typeof s.output === "string" ? s.output : JSON.stringify(s.output ?? null),
            isError: false,
          },
    );
  }
  return map;
}

export interface ReplayEdits {
  /** Replaces the system prompt. */
  system?: string;
  model?: string;
  maxTokens?: number;
}

/** Recorded request + UI edits → the request to send. Never mutates the input. */
export function applyEdits(request: Request, edits: ReplayEdits): Request {
  const out: Request = structuredClone(request);
  if (edits.system !== undefined) out.system = edits.system;
  if (edits.model) out.model = edits.model;
  if (edits.maxTokens) out.max_tokens = edits.maxTokens;
  delete out.stream;
  return out;
}

/** Why a recorded request can't be replayed, or null if it can. */
export function cannotReplay(request: unknown): string | null {
  if (!request || typeof request !== "object") return "This step has no recorded request.";
  const r = request as Record<string, unknown>;
  if (r._truncated) return "This step's request was over 256 KB, so only a preview was stored.";
  if (!Array.isArray(r.messages))
    return "This step's request has no messages (not a Messages API call).";
  if (typeof r.model !== "string") return "This step's request has no model.";
  return null;
}

export async function runReplay(opts: {
  request: Request;
  recorded: Map<string, ToolRecording[]>;
  callModel: (request: Request) => Promise<ModelResponse>;
  maxTurns?: number;
  onStep?: (step: ReplayStep) => void | Promise<void>;
  now?: () => number;
}): Promise<ReplayResult> {
  const now = opts.now ?? Date.now;
  const maxTurns = opts.maxTurns ?? 10;
  const used = new Map<string, number>();
  const steps: ReplayStep[] = [];
  const record = async (s: ReplayStep) => {
    steps.push(s);
    await opts.onStep?.(s);
  };
  let request: Request = structuredClone(opts.request);

  for (let turn = 0; turn < maxTurns; turn++) {
    const startedAt = now();
    let response: ModelResponse;
    try {
      response = await opts.callModel(request);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await record({ kind: "llm", request, error, startedAt, endedAt: now() });
      return { status: "error", steps, reason: error };
    }
    await record({ kind: "llm", request, response, startedAt, endedAt: now() });

    const messages = [
      ...(request.messages ?? []),
      { role: "assistant" as const, content: response.content },
    ];
    if (response.stop_reason === "pause_turn") {
      request = { ...request, messages };
      continue;
    }
    const calls = response.content.filter((b) => b.type === "tool_use");
    if (calls.length === 0) {
      const output = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text ?? "")
        .join("\n");
      return response.stop_reason === "refusal"
        ? { status: "completed", steps, output: output || "(refused)" }
        : { status: "completed", steps, output };
    }

    const results: ContentBlock[] = [];
    for (const call of calls) {
      const key = toolKey(call.name ?? "", call.input);
      const recs = opts.recorded.get(key);
      const t = now();
      if (!recs?.length) {
        await record({
          kind: "tool",
          name: call.name ?? "",
          input: call.input,
          matched: false,
          startedAt: t,
          endedAt: t,
        });
        return {
          status: "diverged",
          steps,
          reason: `The model called ${call.name}(${stableStringify(call.input)}), which the original run never did, so there's no recorded result to reuse.`,
        };
      }
      const i = used.get(key) ?? 0;
      used.set(key, i + 1);
      const result = recs[Math.min(i, recs.length - 1)] as ToolRecording;
      await record({
        kind: "tool",
        name: call.name ?? "",
        input: call.input,
        matched: true,
        result,
        startedAt: t,
        endedAt: now(),
      });
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: result.content as never,
        ...(result.isError ? { is_error: true } : {}),
      });
    }
    request = { ...request, messages: [...messages, { role: "user", content: results }] };
  }
  return { status: "max_turns", steps, reason: `Stopped after ${maxTurns} model calls.` };
}
