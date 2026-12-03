import { getIssue, ISSUE_KINDS, listIssueTraces } from "@agentscope/db";
import { readApi } from "@/lib/read-api";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/issues/:id → the issue and its latest 20 runs. */
export const GET = readApi<{ id: string }>(async (projectId, _url, { id }) => {
  const issue = await getIssue(db, projectId, id);
  if (!issue) return null;
  const traces = await listIssueTraces(db, issue.id, 20);
  return {
    ...issue,
    kindLabel: ISSUE_KINDS[issue.kind].label,
    explain: ISSUE_KINDS[issue.kind].explain,
    traces: traces.map((t) => ({ traceId: t.traceId, spanId: t.spanId, seenAt: t.seenAt })),
  };
});
