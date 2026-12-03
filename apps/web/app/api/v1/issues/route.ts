import { ISSUE_KINDS, type IssueStatus, listIssues } from "@agentscope/db";
import { readApi } from "@/lib/read-api";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATUSES = ["open", "resolved", "ignored"];

/** GET /api/v1/issues?status=open|resolved|ignored */
export const GET = readApi(async (projectId, url) => {
  const s = url.searchParams.get("status") ?? "open";
  const status = (STATUSES.includes(s) ? s : "open") as IssueStatus;
  const issues = await listIssues(db, projectId, { status });
  return {
    issues: issues.map((i) => ({
      ...i,
      kindLabel: ISSUE_KINDS[i.kind].label,
      explain: ISSUE_KINDS[i.kind].explain,
    })),
  };
});
