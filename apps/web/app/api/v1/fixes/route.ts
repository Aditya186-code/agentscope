import { listFixes } from "@agentscope/db";
import { limitOf, readApi } from "@/lib/read-api";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/fixes?issue=<id>&state=proposed|applied|verified|recurring|dismissed */
export const GET = readApi(async (projectId, url) => {
  const issueId = url.searchParams.get("issue") ?? undefined;
  const state = url.searchParams.get("state");
  const fixes = await listFixes(db, projectId, { issueId, limit: limitOf(url, 50, 200) });
  return {
    fixes: fixes
      .filter((f) => !state || f.state === state)
      .map((f) => ({
        id: f.id,
        state: f.state,
        issueId: f.issueId,
        issueTitle: f.issueTitle,
        agent: f.issueAgent,
        changes: [f.edits.system !== undefined && "system prompt", f.edits.model && "model"].filter(
          Boolean,
        ),
        fixed: f.fixed,
        broke: f.broke,
        total: f.total,
        createdAt: f.createdAt,
      })),
  };
});
