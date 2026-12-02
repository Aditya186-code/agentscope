import { z } from "zod";

export const SPAN_TYPES = ["agent", "llm", "tool", "retrieval", "custom"] as const;
export const SpanType = z.enum(SPAN_TYPES);
export type SpanType = z.infer<typeof SpanType>;

export const SpanStatus = z.enum(["ok", "error"]);
export type SpanStatus = z.infer<typeof SpanStatus>;

/** IDs are generated client-side (SDK) so retries are idempotent. */
const Id = z.string().min(1).max(128);
const Timestamp = z.iso.datetime({ offset: true });

export const Usage = z.object({
  promptTokens: z.number().int().nonnegative().default(0),
  completionTokens: z.number().int().nonnegative().default(0),
  cacheReadTokens: z.number().int().nonnegative().default(0),
  cacheWriteTokens: z.number().int().nonnegative().default(0),
});
export type Usage = z.infer<typeof Usage>;

export const SpanStart = z.object({
  id: Id,
  traceId: Id,
  parentId: Id.nullable().default(null),
  name: z.string().min(1).max(256),
  type: SpanType.default("custom"),
  startTime: Timestamp,
  input: z.unknown().optional(),
  model: z.string().max(128).optional(),
  provider: z.string().max(64).optional(),
  sessionId: z.string().max(256).optional(),
  userId: z.string().max(256).optional(),
  tags: z.array(z.string().max(64)).max(50).default([]),
  attributes: z.record(z.string(), z.string()).default({}),
});
export type SpanStart = z.infer<typeof SpanStart>;

export const SpanEnd = z.object({
  id: Id,
  traceId: Id,
  endTime: Timestamp,
  output: z.unknown().optional(),
  status: SpanStatus.default("ok"),
  errorMessage: z.string().max(4096).optional(),
  model: z.string().max(128).optional(),
  usage: Usage.optional(),
});
export type SpanEnd = z.infer<typeof SpanEnd>;

export const IngestEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("span-start"), span: SpanStart }),
  z.object({ type: z.literal("span-end"), span: SpanEnd }),
]);
export type IngestEvent = z.infer<typeof IngestEvent>;

export const MAX_BATCH_SIZE = 500;

export const IngestBatch = z.object({
  batch: z.array(IngestEvent).min(1).max(MAX_BATCH_SIZE),
});
export type IngestBatch = z.infer<typeof IngestBatch>;

/** What clients send (before defaults are applied). Use this type in the SDK. */
export type IngestEventInput = z.input<typeof IngestEvent>;
export type UsageInput = z.input<typeof Usage>;
