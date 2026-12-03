import { type ExplainSpan, explainRequest, parseExplanation } from "@agentscope/evals";
import { calculateCost } from "@agentscope/pricing";
import type { ExplainJob } from "@agentscope/queue";

export interface ExplainResponse {
  content: unknown;
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  };
}

export interface ExplainDeps {
  load: (projectId: string, traceId: string) => Promise<ExplainSpan[]>;
  /** The project's Claude call, or null when it has no provider key. */
  modelFor: (projectId: string) => Promise<((req: unknown) => Promise<ExplainResponse>) | null>;
  save: (
    o:
      | { status: "done"; result: unknown; model: string; costUsd: number | null }
      | { status: "error"; error: string },
  ) => Promise<unknown>;
}

/** Runs one "why did this fail?" request. Errors are saved for the UI, never thrown. */
export async function runExplainJob(job: ExplainJob, d: ExplainDeps) {
  try {
    const spans = await d.load(job.projectId, job.traceId);
    if (spans.length === 0) return d.save({ status: "error", error: "Trace not found." });
    const call = await d.modelFor(job.projectId);
    if (!call)
      return d.save({
        status: "error",
        error: "Add an Anthropic API key under Settings → Model provider to use explanations.",
      });
    const res = await call(explainRequest(spans));
    const result = parseExplanation(res.content, spans);
    const costUsd = calculateCost(res.model, {
      promptTokens: res.usage.input_tokens,
      completionTokens: res.usage.output_tokens,
      cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
    });
    return d.save({ status: "done", result, model: res.model, costUsd });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return d.save({ status: "error", error: `Claude call failed: ${msg}` });
  }
}
