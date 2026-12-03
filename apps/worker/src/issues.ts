import {
  type Detection,
  type DetectOptions,
  type DetectSpan,
  detectIssues,
  ISSUE_KINDS,
  type Issue,
  type IssueEvent,
  rootOf,
} from "@agentscope/db";

/** How long after a trace's last write it's scanned (lets the rest of the run arrive). */
export const SCAN_DELAY_MS = 30_000;
const STUCK_AFTER_MS = 10 * 60_000;

export interface ScanDeps {
  /** Claims up to `limit` traces whose scan time has come. */
  due: (limit: number) => Promise<{ projectId: string; traceId: string }[]>;
  load: (projectId: string, traceId: string) => Promise<DetectSpan[]>;
  record: (
    projectId: string,
    traceId: string,
    d: Detection,
  ) => Promise<{ issue: Issue; event: IssueEvent }>;
  /** Scan this trace again at `at` (unfinished runs, to catch stuck ones). */
  requeue: (projectId: string, traceId: string, at: number) => Promise<void>;
  notify: (projectId: string, issue: Issue, event: "new" | "regressed") => Promise<void>;
  /** Called once per finished run after detection (online scoring hooks in here). */
  onFinished?: (projectId: string, traceId: string, root: DetectSpan) => void;
  detect?: DetectOptions;
  now?: () => Date;
}

/** One pass: detect issues in every due trace. Never throws per trace. */
export async function scanDueTraces(d: ScanDeps, limit = 100) {
  const now = d.now?.() ?? new Date();
  let scanned = 0;
  let detected = 0;
  for (const { projectId, traceId } of await d.due(limit)) {
    try {
      const spans = await d.load(projectId, traceId);
      const root = rootOf(spans);
      if (!root) continue;
      scanned++;
      if (!root.endTime) {
        const start = root.startTime?.getTime() ?? now.getTime();
        if (now.getTime() - start < STUCK_AFTER_MS)
          await d.requeue(projectId, traceId, start + STUCK_AFTER_MS + 5_000);
      }
      for (const det of detectIssues(spans, {
        stuckAfterMs: STUCK_AFTER_MS,
        ...d.detect,
        now,
      })) {
        const { issue, event } = await d.record(projectId, traceId, det);
        detected++;
        if (event) await d.notify(projectId, issue, event).catch(() => {});
      }
      if (root.endTime) d.onFinished?.(projectId, traceId, root);
    } catch (err) {
      // The project was deleted after the run was queued: nothing to record.
      if ((err as { cause?: { code?: string } })?.cause?.code === "23503") continue;
      console.warn(`issue scan of ${traceId} failed: ${err instanceof Error ? err.message : err}`);
    }
  }
  return { scanned, detected };
}

/** Unique trace ids in a batch of ingest events. */
export function traceIdsOf(events: { span: { traceId: string } }[]): string[] {
  return [...new Set(events.map((e) => e.span.traceId))];
}

/** Slack/webhook text for a new or regressed issue. */
export function issueAlertText(o: {
  issue: Pick<Issue, "id" | "kind" | "title" | "agent" | "count">;
  event: "new" | "regressed";
  project: string;
  appUrl?: string;
}): string {
  const head =
    o.event === "new"
      ? `🆕 New issue in ${o.project}: ${o.issue.title}`
      : `🔁 Regressed in ${o.project} (was resolved): ${o.issue.title}`;
  const kind = ISSUE_KINDS[o.issue.kind];
  const url = o.appUrl ? `${o.appUrl.replace(/\/$/, "")}/issues/${o.issue.id}` : undefined;
  return [head, `${kind.label} · ${o.issue.agent} · ${kind.explain}`, url]
    .filter(Boolean)
    .join("\n");
}
