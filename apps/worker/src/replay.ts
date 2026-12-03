import type { SpanRow, SpanStore } from "@agentscope/db";
import type { ReplayJob } from "@agentscope/queue";
import {
  applyEdits,
  cannotReplay,
  type ModelResponse,
  type ReplayStep,
  type Request,
  recordedToolResults,
  runReplay,
} from "@agentscope/replay";
import type { IngestEvent } from "@agentscope/schema";

export interface ReplayDeps {
  store: Pick<SpanStore, "getTrace" | "writeEvents">;
  /** Returns a model caller for the project, or null when it has no provider key. */
  modelFor: (projectId: string) => Promise<((req: Request) => Promise<ModelResponse>) | null>;
  now?: () => number;
}

/** What the replay root span's output holds (read by the diff page). */
export interface ReplayOutcome {
  status: "completed" | "diverged" | "max_turns" | "error";
  reason?: string;
  output?: string;
}

const iso = (ms: number) => new Date(ms).toISOString();
const byStart = (a: SpanRow, b: SpanRow) =>
  (a.startTime?.getTime() ?? 0) - (b.startTime?.getTime() ?? 0);

/**
 * Runs one replay job and records it as a new trace (tag "replay", attributes
 * replayOf / replayFrom). Spans are written as each step finishes, so the UI
 * shows progress live. Never throws for expected failures: they're recorded on
 * the trace so the user sees why.
 */
export async function runReplayJob(job: ReplayJob, deps: ReplayDeps): Promise<ReplayOutcome> {
  const now = deps.now ?? Date.now;
  const { projectId, replayTraceId: traceId } = job;
  const rootId = `${traceId}-root`;
  const write = (events: IngestEvent[]) => deps.store.writeEvents(projectId, events);

  const spans = (await deps.store.getTrace(projectId, job.traceId)).sort(byStart);
  const target = spans.find((s) => s.id === job.spanId);
  const root = spans.find((s) => !s.parentId);
  const started = now();
  await write([
    {
      type: "span-start",
      span: {
        id: rootId,
        traceId,
        parentId: null,
        name: `replay: ${root?.name ?? "trace"}`,
        type: "agent",
        startTime: iso(started),
        input: { replayOf: job.traceId, fromSpan: job.spanId, edits: job.edits },
        tags: ["replay"],
        attributes: { replayOf: job.traceId, replayFrom: job.spanId },
      },
    },
  ]);
  const finish = async (outcome: ReplayOutcome) => {
    await write([
      {
        type: "span-end",
        span: {
          id: rootId,
          traceId,
          endTime: iso(now()),
          output: outcome,
          status: outcome.status === "error" ? "error" : "ok",
          errorMessage: outcome.status === "error" ? outcome.reason : undefined,
        },
      },
    ]);
    return outcome;
  };

  try {
    if (target?.type !== "llm")
      return finish({ status: "error", reason: "That step isn't an LLM call in this trace." });
    const why = cannotReplay(target.input);
    if (why) return finish({ status: "error", reason: why });
    const callModel = await deps.modelFor(projectId);
    if (!callModel)
      return finish({
        status: "error",
        reason: "Add an Anthropic API key for this project in Settings to replay.",
      });

    const recorded = recordedToolResults(
      spans.filter((s) => s.type === "llm").map((s) => s.input as Request),
      spans
        .filter((s) => s.type === "tool" || s.type === "retrieval")
        .map((s) => ({
          name: s.name ?? "",
          input: s.input,
          output: s.output,
          error: s.errorMessage,
        })),
    );

    let n = 0;
    const onStep = async (step: ReplayStep) => {
      const id = `${traceId}-${++n}`;
      const base = { id, traceId, parentId: rootId, startTime: iso(step.startedAt) };
      if (step.kind === "llm") {
        const r = step.response;
        const u = r?.usage ?? {};
        await write([
          {
            type: "span-start",
            span: {
              ...base,
              name: "anthropic.messages.create",
              type: "llm",
              provider: "anthropic",
              model: String(step.request.model ?? ""),
              input: step.request,
              tags: [],
              // Marks replayed calls so they don't count as production prompt versions.
              attributes: { replay: "1" },
            },
          },
          {
            type: "span-end",
            span: {
              id,
              traceId,
              endTime: iso(step.endedAt),
              status: step.error ? "error" : "ok",
              errorMessage: step.error,
              model: r?.model ?? String(step.request.model ?? ""),
              output: r ? { content: r.content, stop_reason: r.stop_reason } : undefined,
              usage: r
                ? {
                    promptTokens: u.input_tokens ?? 0,
                    completionTokens: u.output_tokens ?? 0,
                    cacheReadTokens: u.cache_read_input_tokens ?? 0,
                    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
                  }
                : undefined,
            },
          },
        ]);
      } else {
        await write([
          {
            type: "span-start",
            span: {
              ...base,
              name: step.name,
              type: "tool",
              input: step.input,
              tags: [],
              attributes: { replay: step.matched ? "recorded result" : "not in original run" },
            },
          },
          {
            type: "span-end",
            span: {
              id,
              traceId,
              endTime: iso(step.endedAt),
              output: step.result?.content,
              status: !step.matched || step.result?.isError ? "error" : "ok",
              errorMessage: !step.matched
                ? "The original run never made this call, so replay stopped here."
                : step.result?.isError
                  ? String(step.result.content)
                  : undefined,
            },
          },
        ]);
      }
    };

    const result = await runReplay({
      request: applyEdits(target.input as Request, job.edits),
      recorded,
      callModel,
      onStep,
      now,
    });
    return finish({ status: result.status, reason: result.reason, output: result.output });
  } catch (err) {
    // Unexpected failure (e.g. store down): still close the replay so the UI stops waiting.
    return finish({
      status: "error",
      reason: `Replay crashed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}
