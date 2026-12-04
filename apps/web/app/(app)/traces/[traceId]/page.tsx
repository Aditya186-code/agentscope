import {
  feedbackForTrace,
  ISSUE_KINDS,
  issuesForTrace,
  onlineScoresForTrace,
  reviewForTrace,
} from "@agentscope/db";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { VIEW_COOKIE } from "./shared";
import { TraceView, type ViewSpan } from "./trace-view";

export const dynamic = "force-dynamic";

export default async function TracePage({
  params,
  searchParams,
}: {
  params: Promise<{ traceId: string }>;
  searchParams: Promise<{ span?: string; why?: string }>;
}) {
  const [{ traceId }, { span, why }] = await Promise.all([params, searchParams]);
  const [{ project }, jar] = await Promise.all([requireContext(), cookies()]);
  const savedView = jar.get(VIEW_COOKIE)?.value;
  const [rows, issues, scores, review, feedback] = await Promise.all([
    store.getTraceSpans(project.projectId, traceId),
    issuesForTrace(db, project.projectId, traceId),
    onlineScoresForTrace(db, project.projectId, traceId),
    reviewForTrace(db, project.projectId, traceId),
    feedbackForTrace(db, project.projectId, traceId),
  ]);
  if (rows.length === 0) notFound();

  // Plain, serialisable objects for the client component.
  const spans: ViewSpan[] = rows.map((s) => ({
    id: s.id,
    parentId: s.parentId,
    name: s.name,
    type: s.type ?? "custom",
    status: s.status,
    errorMessage: s.errorMessage,
    start: s.startTime?.getTime() ?? null,
    end: s.endTime?.getTime() ?? null,
    model: s.model,
    promptTokens: s.promptTokens,
    completionTokens: s.completionTokens,
    cacheReadTokens: s.cacheReadTokens,
    cacheWriteTokens: s.cacheWriteTokens,
    costUsd: s.costUsd === null ? null : Number(s.costUsd),
    userId: s.userId,
    sessionId: s.sessionId,
    tags: s.tags ?? [],
  }));

  const replayOf = rows.find((s) => s.parentId === null)?.attributes?.replayOf ?? null;
  return (
    <TraceView
      traceId={traceId}
      spans={spans}
      initialSpanId={span ?? null}
      replayOf={replayOf}
      initialWhy={why === "1"}
      initialView={savedView === "tree" || savedView === "transcript" ? savedView : undefined}
      review={review ? { status: review.status, verdict: review.verdict, note: review.note } : null}
      scores={scores.map(({ rule, score, reason, judgedBy }) => ({
        rule,
        score,
        reason,
        judgedBy,
      }))}
      issues={issues.map((i) => ({ id: i.id, title: i.title, label: ISSUE_KINDS[i.kind].label }))}
      feedback={feedback.map((f) => ({ value: f.value, comment: f.comment, user: f.endUserId }))}
    />
  );
}
