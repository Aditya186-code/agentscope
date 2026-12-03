import { stableStringify } from "@agentscope/replay";
import type { Score, ScorerConfig } from "@agentscope/schema";
import { validateJsonSchema } from "./json-schema.ts";

export interface ScoreInput {
  input: unknown;
  output: unknown;
  expected?: unknown;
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
