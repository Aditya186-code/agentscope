import { issuesForTrace, onlineScoresForTrace } from "@agentscope/db";
import { readApi } from "@/lib/read-api";
import { db, store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/traces/:traceId → span tree (no payloads; fetch a span for input/output), issues, scores. */
export const GET = readApi<{ traceId: string }>(async (projectId, _url, { traceId }) => {
  const [spans, issues, scores] = await Promise.all([
    store.getTraceSpans(projectId, traceId),
    issuesForTrace(db, projectId, traceId),
    onlineScoresForTrace(db, projectId, traceId),
  ]);
  if (spans.length === 0) return null;
  return {
    traceId,
    spans,
    issues: issues.map((i) => ({ id: i.id, kind: i.kind, title: i.title, status: i.status })),
    scores,
  };
});
