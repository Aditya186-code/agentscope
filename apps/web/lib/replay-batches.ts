import "server-only";
import { getIssue, listIssueTraces, PROMPT_VERSION_ATTR, type SpanSummary } from "@agentscope/db";
import { db, store } from "./server";

export const MAX_BATCH = 50;

const byStart = (a: SpanSummary, b: SpanSummary) =>
  (a.startTime?.getTime() ?? 0) - (b.startTime?.getTime() ?? 0);

export interface BatchSource {
  label: string;
  runs: { traceId: string; spanId: string }[];
}

/**
 * Runs to replay and the step to replay each from: the first LLM call (with that prompt
 * version, for a prompt source). "prompt:<version>" or "issue:<id>".
 */
export async function pickRuns(
  projectId: string,
  source: string,
  n: number,
): Promise<BatchSource | null> {
  const limit = Math.min(Math.max(n, 1), MAX_BATCH);
  const [kind, ref = ""] = [
    source.slice(0, source.indexOf(":")),
    source.slice(source.indexOf(":") + 1),
  ];
  let traceIds: string[];
  let label: string;
  let match: (s: SpanSummary) => boolean = () => true;
  if (kind === "prompt" && ref) {
    traceIds = await store.promptVersionTraceIds(projectId, ref, limit);
    label = `prompt ${ref}`;
    match = (s) => s.attributes?.[PROMPT_VERSION_ATTR] === ref;
  } else if (kind === "issue" && ref) {
    const issue = await getIssue(db, projectId, ref);
    if (!issue) return null;
    traceIds = (await listIssueTraces(db, issue.id, limit)).map((t) => t.traceId);
    label = `issue "${issue.title}"`;
  } else return null;

  const spans = await Promise.all(traceIds.map((t) => store.getTraceSpans(projectId, t)));
  const runs = traceIds.flatMap((traceId, i) => {
    const step = (spans[i] ?? []).filter((s) => s.type === "llm" && match(s)).sort(byStart)[0];
    return step ? [{ traceId, spanId: step.id }] : [];
  });
  return { label, runs };
}
