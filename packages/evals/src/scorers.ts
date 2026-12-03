import { stableStringify } from "@agentscope/replay";
import type { Score, ScorerConfig, ToolCall } from "@agentscope/schema";
import { validateJsonSchema } from "./json-schema.ts";

export interface ScoreInput {
  input: unknown;
  output: unknown;
  expected?: unknown;
  /** Tool spans the run made (the eval CLI records them); tool_* scorers need it. */
  toolCalls?: ToolCall[];
}

/** Calls an LLM for `llm_judge` and returns its text reply (Claude in practice; injected). */
export type Judge = (req: { model: string; system: string; prompt: string }) => Promise<string>;

export const DEFAULT_JUDGE_MODEL = "claude-opus-5-5";

/** Display name: `name` or the type (`contains`, `llm_judge`, …). */
export const scorerName = (s: ScorerConfig) => s.name ?? s.type;

const text = (v: unknown): string =>
  v == null ? "" : typeof v === "string" ? v : JSON.stringify(v);

const parsed = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

/** `want` is contained in `got`: objects by key (recursively), everything else by value. */
export function isSubset(want: unknown, got: unknown): boolean {
  if (want && typeof want === "object" && !Array.isArray(want)) {
    if (!got || typeof got !== "object" || Array.isArray(got)) return false;
    return Object.entries(want).every(([k, v]) => isSubset(v, (got as Record<string, unknown>)[k]));
  }
  return stableStringify(want) === stableStringify(got);
}

const NO_TOOLS: Score = {
  score: 0,
  reason:
    'No tool calls recorded: run the task with `agentscope eval run` (tool spans need type: "tool")',
};

const clip = (s: string) => (s.length > 4000 ? `${s.slice(0, 3999)}…` : s);
const called = (calls: ToolCall[]) =>
  calls.length ? calls.map((c) => c.name).join(" → ") : "none";

function toolScore(s: ScorerConfig, x: ScoreInput): Score | null {
  const calls = x.toolCalls;
  switch (s.type) {
    case "tool_called": {
      if (!calls) return NO_TOOLS;
      const named = calls.filter((c) => c.name === s.tool);
      const hits = s.args ? named.filter((c) => isSubset(s.args, parsed(c.input))) : named;
      if (s.never)
        return pass(hits.length === 0, `Called ${s.tool} ${hits.length}× (should never)`);
      if (hits.length) return { score: 1 };
      return {
        score: 0,
        reason: clip(
          named.length
            ? `${s.tool} was called with different arguments: ${text(named[0]?.input)}`
            : `${s.tool} was never called (called: ${called(calls)})`,
        ),
      };
    }
    case "tool_sequence": {
      if (!calls) return NO_TOOLS;
      const want = s.tools ?? (x.expected as { tools?: unknown } | null)?.tools;
      if (!Array.isArray(want) || want.length === 0)
        return { score: 0, reason: "No tools to expect: set `tools` or expected.tools" };
      const got = calls.map((c) => c.name);
      let k = 0;
      if (s.exact) while (k < want.length && got[k] === want[k]) k++;
      else for (const g of got) if (k < want.length && g === want[k]) k++;
      const ok = s.exact ? k === want.length && got.length === want.length : k === want.length;
      if (ok) return { score: 1 };
      return {
        score: k / Math.max(want.length, s.exact ? got.length : 0),
        reason: clip(`Expected ${want.join(" → ")}; called ${called(calls)}`),
      };
    }
    case "tool_success": {
      if (!calls) return NO_TOOLS;
      const failed = calls.filter((c) => c.error !== undefined);
      if (!failed.length) return { score: 1 };
      return {
        score: (calls.length - failed.length) / calls.length,
        reason: clip(failed.map((c) => `${c.name} failed: ${c.error}`).join("; ")),
      };
    }
    default:
      return null;
  }
}

const pass = (ok: boolean, reason?: string): Score => (ok ? { score: 1 } : { score: 0, reason });

export const JUDGE_SYSTEM =
  "You grade the output of an AI agent against a rubric. Be strict and consistent. " +
  'Reply with only a JSON object: {"score": <integer 1-5>, "reasoning": "<one or two sentences>"}. ' +
  "5 = fully meets the rubric, 1 = fails it.";

export function judgePrompt(rubric: string, x: ScoreInput): string {
  const parts = [`<rubric>\n${rubric}\n</rubric>`, `<input>\n${text(x.input)}\n</input>`];
  if (x.expected !== undefined)
    parts.push(`<reference_answer>\n${text(x.expected)}\n</reference_answer>`);
  parts.push(`<output>\n${text(x.output)}\n</output>`);
  return parts.join("\n\n");
}

/** Reads `{"score": 1-5, "reasoning": "..."}` out of a judge reply. */
export function parseJudgeReply(reply: string): Score {
  const json = reply.match(/\{[\s\S]*\}/)?.[0];
  let n: number | undefined;
  let reason: string | undefined;
  try {
    const o = JSON.parse(json ?? "");
    n = Number(o.score);
    reason = typeof o.reasoning === "string" ? o.reasoning : undefined;
  } catch {
    n = Number(reply.match(/\b([1-5])\b/)?.[1]);
  }
  if (!Number.isFinite(n) || (n as number) < 1 || (n as number) > 5)
    return { score: 0, reason: `Judge reply had no 1–5 score: ${reply.slice(0, 200)}` };
  return { score: ((n as number) - 1) / 4, reason: reason?.slice(0, 4000) };
}

/** Scores one output. Never throws: a broken scorer gives 0 with the reason. */
export async function runScorer(s: ScorerConfig, x: ScoreInput, judge?: Judge): Promise<Score> {
  try {
    switch (s.type) {
      case "tool_called":
      case "tool_sequence":
      case "tool_success":
        return toolScore(s, x) as Score;
      case "exact": {
        const a = typeof x.output === "string" ? x.output.trim() : stableStringify(x.output);
        const b = typeof x.expected === "string" ? x.expected.trim() : stableStringify(x.expected);
        return pass(a === b, "Output differs from expected");
      }
      case "contains": {
        const needle = s.value ?? text(x.expected);
        if (!needle) return { score: 0, reason: "Nothing to look for: no value and no expected" };
        const hay = text(x.output);
        const ok = s.ignoreCase
          ? hay.toLowerCase().includes(needle.toLowerCase())
          : hay.includes(needle);
        return pass(ok, `Output doesn't contain "${needle.slice(0, 80)}"`);
      }
      case "regex":
        return pass(
          new RegExp(s.pattern, s.flags).test(text(x.output)),
          `Output doesn't match /${s.pattern}/`,
        );
      case "json_schema": {
        const err = validateJsonSchema(parsed(x.output), s.schema);
        return err ? { score: 0, reason: err } : { score: 1 };
      }
      case "numeric": {
        const n = typeof x.output === "number" ? x.output : Number(text(x.output).trim());
        if (!Number.isFinite(n)) return { score: 0, reason: "Output isn't a number" };
        const ok = (s.min === undefined || n >= s.min) && (s.max === undefined || n <= s.max);
        return pass(ok, `${n} is outside [${s.min ?? "-∞"}, ${s.max ?? "∞"}]`);
      }
      case "llm_judge": {
        if (!judge) return { score: 0, reason: "No judge configured (needs an Anthropic key)" };
        const reply = await judge({
          model: s.model ?? DEFAULT_JUDGE_MODEL,
          system: JUDGE_SYSTEM,
          prompt: judgePrompt(s.rubric, x),
        });
        return parseJudgeReply(reply);
      }
    }
  } catch (err) {
    return { score: 0, reason: `Scorer failed: ${err instanceof Error ? err.message : err}` };
  }
}
