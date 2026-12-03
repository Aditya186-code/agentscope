import { z } from "zod";

/** Scorer configs. Every scorer returns a score in [0, 1]. */
const name = z.string().min(1).max(64).optional();
export const ScorerConfig = z.discriminatedUnion("type", [
  /** output deep-equals expected (strings compared trimmed). */
  z.object({ type: z.literal("exact"), name }),
  /** output text contains `value` (default: expected as text). */
  z.object({
    type: z.literal("contains"),
    name,
    value: z.string().max(10_000).optional(),
    ignoreCase: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("regex"),
    name,
    pattern: z.string().min(1).max(1000),
    flags: z
      .string()
      .regex(/^[imsu]*$/)
      .optional(),
  }),
  /** output (or output parsed as JSON) matches a JSON Schema (common subset). */
  z.object({ type: z.literal("json_schema"), name, schema: z.record(z.string(), z.unknown()) }),
  /** numeric output within [min, max]. */
  z.object({
    type: z.literal("numeric"),
    name,
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  /** The agent called `tool` (with `args` as a subset of its input), or never did (`never`). */
  z.object({
    type: z.literal("tool_called"),
    name,
    tool: z.string().min(1).max(256),
    args: z.record(z.string(), z.unknown()).optional(),
    never: z.boolean().optional(),
  }),
  /**
   * Tools were called in this order (others may come in between, unless `exact`).
   * Default `tools`: the item's `expected.tools`. Score = longest matched prefix share.
   */
  z.object({
    type: z.literal("tool_sequence"),
    name,
    tools: z.array(z.string().min(1).max(256)).max(100).optional(),
    exact: z.boolean().optional(),
  }),
  /** Share of tool calls that didn't fail (1 when none were made). */
  z.object({ type: z.literal("tool_success"), name }),
  /** Claude grades the output 1–5 against a rubric; score = (n − 1) / 4. */
  z.object({
    type: z.literal("llm_judge"),
    name,
    rubric: z.string().min(1).max(10_000),
    model: z.string().max(128).optional(),
  }),
]);
export type ScorerConfig = z.infer<typeof ScorerConfig>;
export type ScorerType = ScorerConfig["type"];

/** A tool span the agent ran, recorded in-process by the SDK (`SpanOptions.toolCalls`). */
export interface ToolCall {
  name: string;
  input?: unknown;
  output?: unknown;
  error?: string;
}

export const Score = z.object({
  score: z.number().min(0).max(1),
  reason: z.string().max(4000).optional(),
});
export type Score = z.infer<typeof Score>;

export const ExperimentResult = z.object({
  /** Dataset item id; results of two experiments are matched on it. */
  itemId: z.string().max(128).nullable().optional(),
  input: z.unknown(),
  expected: z.unknown().optional(),
  output: z.unknown().optional(),
  error: z.string().max(4000).optional(),
  traceId: z.string().max(128).optional(),
  scores: z.record(z.string().max(64), Score).default({}),
  costUsd: z.number().nonnegative().optional(),
  latencyMs: z.number().nonnegative().optional(),
});
export type ExperimentResult = z.infer<typeof ExperimentResult>;

export const MAX_EXPERIMENT_RESULTS = 5000;

/** What `agentscope eval run` uploads. The id is client-generated so retries are idempotent. */
export const ExperimentUpload = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(200),
  datasetId: z.uuid().nullable().optional(),
  gitSha: z.string().max(64).optional(),
  branch: z.string().max(256).optional(),
  scorers: z.array(ScorerConfig).max(20).default([]),
  metadata: z.record(z.string().max(64), z.string().max(1000)).default({}),
  results: z.array(ExperimentResult).min(1).max(MAX_EXPERIMENT_RESULTS),
});
export type ExperimentUpload = z.infer<typeof ExperimentUpload>;

/** A dataset item as stored/exported (JSONL: one of these per line). */
export const DatasetItemInput = z.object({
  input: z.unknown().refine((v) => v !== undefined, "input is required"),
  expected: z.unknown().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type DatasetItemInput = z.infer<typeof DatasetItemInput>;
