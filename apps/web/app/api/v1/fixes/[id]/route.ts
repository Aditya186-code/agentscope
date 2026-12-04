import {
  diffText,
  FIX_STATES,
  fixCommand,
  getDataset,
  getFix,
  getReplayBatch,
  ISSUE_KINDS,
  type IssueKind,
  lineDiff,
} from "@agentscope/db";
import { clip, readApi } from "@/lib/read-api";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/fixes/:id → everything needed to apply a fix in the repo and verify it. */
export const GET = readApi<{ id: string }>(async (projectId, _url, { id }) => {
  const f = await getFix(db, projectId, id);
  if (!f) return null;
  const [dataset, batch] = await Promise.all([
    f.datasetId ? getDataset(db, projectId, f.datasetId) : null,
    f.batchId ? getReplayBatch(db, projectId, f.batchId) : null,
  ]);
  const kind = ISSUE_KINDS[f.issueKind as IssueKind];
  return {
    id: f.id,
    state: f.state,
    stateExplain: FIX_STATES[f.state].explain,
    issue: {
      id: f.issueId,
      title: f.issueTitle,
      kind: kind?.label ?? f.issueKind,
      explain: kind?.explain,
      agent: f.issueAgent,
    },
    score: { fixed: f.fixed, broke: f.broke, total: f.total },
    promptVersion: f.promptVersion,
    model:
      f.edits.model && f.edits.model !== f.before.model
        ? { from: f.before.model ?? null, to: f.edits.model }
        : null,
    systemPromptDiff:
      f.edits.system !== undefined
        ? clip(diffText(lineDiff(f.before.system ?? "", f.edits.system), 3), 30_000)
        : null,
    newSystemPrompt: f.edits.system !== undefined ? clip(f.edits.system, 50_000) : null,
    oldSystemPrompt: f.edits.system !== undefined ? clip(f.before.system ?? "", 50_000) : null,
    regressionDataset: dataset
      ? {
          name: dataset.name,
          evalCommand: `pnpm agentscope eval run --dataset ${dataset.name} --entry <your agent entry file>`,
        }
      : null,
    fixedRuns: (batch?.items ?? [])
      .filter((i) => i.verdict === "fixed")
      .slice(0, 10)
      .map((i) => ({ traceId: i.originalTraceId, replayTraceId: i.replayTraceId })),
    note: f.note,
    command: fixCommand(f.id),
  };
});
