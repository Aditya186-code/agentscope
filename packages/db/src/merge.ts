import { calculateCost, type ModelPrice } from "@agentscope/pricing";
import type { IngestEvent } from "@agentscope/schema";
import { componentOf } from "./components.ts";
import { PROMPT_VERSION_ATTR, promptVersion } from "./prompt-version.ts";
import type { SpanInsert } from "./schema.ts";

/** Payloads above this are replaced by a preview so one huge prompt can't bloat the table. */
export const MAX_PAYLOAD_CHARS = 256 * 1024;
const PREVIEW_CHARS = 4 * 1024;

export function truncatePayload(value: unknown): unknown {
  if (value === undefined) return undefined;
  const json = JSON.stringify(value);
  if (json === undefined || json.length <= MAX_PAYLOAD_CHARS) return value;
  return { _truncated: true, originalChars: json.length, preview: json.slice(0, PREVIEW_CHARS) };
}

function defined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Collapses a batch of start/end events into one row per span id.
 * Needed because Postgres rejects an upsert that touches the same row twice.
 */
export function mergeEvents(
  projectId: string,
  events: IngestEvent[],
  /** The project's custom model prices (win over the built-in table). */
  prices?: Record<string, ModelPrice>,
): SpanInsert[] {
  const rows = new Map<string, SpanInsert>();

  for (const event of events) {
    const s = event.span;
    const row = rows.get(s.id) ?? { projectId, id: s.id, traceId: s.traceId };

    if (event.type === "span-start") {
      const e = event.span;
      Object.assign(
        row,
        defined({
          parentId: e.parentId ?? undefined,
          name: e.name,
          type: e.type,
          startTime: new Date(e.startTime),
          input: truncatePayload(e.input),
          model: e.model,
          provider: e.provider,
          sessionId: e.sessionId,
          userId: e.userId,
          tags: e.tags,
          attributes: withPromptVersion(e.type, e.input, e.attributes),
          component: componentOf(e) ?? undefined,
        }),
      );
    } else {
      const e = event.span;
      Object.assign(
        row,
        defined({
          endTime: new Date(e.endTime),
          output: truncatePayload(e.output),
          status: e.status,
          errorMessage: e.errorMessage,
          model: e.model,
          promptTokens: e.usage?.promptTokens,
          completionTokens: e.usage?.completionTokens,
          cacheReadTokens: e.usage?.cacheReadTokens,
          cacheWriteTokens: e.usage?.cacheWriteTokens,
        }),
      );
    }
    rows.set(s.id, row);
  }

  for (const row of rows.values()) {
    const hasUsage =
      row.promptTokens != null ||
      row.completionTokens != null ||
      row.cacheReadTokens != null ||
      row.cacheWriteTokens != null;
    if (!hasUsage) continue;
    // Needs model + usage in the same batch. The SDK always sends `model` on span-end for llm spans.
    const cost = calculateCost(row.model, row, prices);
    if (cost !== null) row.costUsd = cost.toFixed(8);
  }

  return [...rows.values()];
}

/** LLM spans get `prompt.version` (hash of system prompt + tools) unless the user set one. */
function withPromptVersion(
  type: string | undefined,
  input: unknown,
  attrs: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (type !== "llm" || attrs?.[PROMPT_VERSION_ATTR] || attrs?.replay) return attrs;
  const v = promptVersion(input);
  return v ? { ...attrs, [PROMPT_VERSION_ATTR]: v } : attrs;
}
