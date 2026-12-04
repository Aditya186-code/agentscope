import { FIX_STATES, type FixState, type FixWithIssue, fixCommand, lineDiff } from "@agentscope/db";
import Link from "next/link";
import { CopyBlock } from "@/components/copy-block";
import { Badge, buttonClass, type Tone } from "@/components/ui";
import { fmtAgo } from "@/lib/format";
import { setFixStatusAction } from "../actions";
import { fieldCls } from "../dialog";

const STATE_TONE: Record<FixState, Tone> = {
  proposed: "accent",
  applied: "neutral",
  verified: "ok",
  recurring: "error",
  dismissed: "neutral",
};

export function FixBadge({ state }: { state: FixState }) {
  return (
    <Badge tone={STATE_TONE[state]} title={FIX_STATES[state].explain}>
      {FIX_STATES[state].label}
    </Badge>
  );
}

/** Old → new system prompt (changed lines with 2 lines of context) and the model change. */
export function PromptDiff({
  before,
  after,
}: {
  before: { system?: string; model?: string };
  after: { system?: string; model?: string };
}) {
  const lines = after.system !== undefined ? lineDiff(before.system ?? "", after.system) : [];
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (l.op !== " ") for (let k = i - 2; k <= i + 2; k++) keep.add(k);
  });
  let last = -1;
  return (
    <div className="flex flex-col gap-2 text-xs">
      {after.model && after.model !== before.model && (
        <p>
          Model <span className="font-mono line-through text-muted">{before.model ?? "?"}</span> →{" "}
          <span className="font-mono">{after.model}</span>
        </p>
      )}
      {keep.size > 0 && (
        <figure aria-label="Prompt change">
          <pre className="font-mono text-[12px] leading-relaxed bg-raised rounded-md py-2 overflow-auto max-h-[320px]">
            {lines.map((l, i) => {
              if (!keep.has(i)) return null;
              const gap = last >= 0 && i > last + 1;
              last = i;
              const cls =
                l.op === "+"
                  ? "bg-ok-soft text-ok"
                  : l.op === "-"
                    ? "bg-error-soft text-error line-through decoration-error/40"
                    : "text-muted";
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines are static
                <span key={i} className="block">
                  {gap && <span className="block px-3 text-faint">…</span>}
                  <span className={`block px-3 whitespace-pre-wrap break-words ${cls}`}>
                    {l.op === " " ? "  " : `${l.op} `}
                    {l.text}
                  </span>
                </span>
              );
            })}
          </pre>
        </figure>
      )}
      {after.system !== undefined && keep.size === 0 && (
        <p className="text-muted">The system prompt is unchanged.</p>
      )}
    </div>
  );
}

/** Fixes for one issue (or all of them, with the issue named). */
export function FixList({ fixes, showIssue }: { fixes: FixWithIssue[]; showIssue?: boolean }) {
  const now = Date.now();
  return (
    <ul className="flex flex-col divide-y divide-line" data-testid="fix-list">
      {fixes.map((f) => (
        <li key={f.id} className="px-4 py-3 flex flex-col gap-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <FixBadge state={f.state} />
            {showIssue ? (
              <Link href={`/issues/${f.issueId}#fixes`} className="font-medium hover:text-accent">
                {f.issueTitle}
              </Link>
            ) : (
              <span className="font-medium">
                {f.edits.system !== undefined ? "New system prompt" : "Model change"}
                {f.edits.system !== undefined && f.edits.model ? " + model" : ""}
              </span>
            )}
            <span className="text-xs text-muted">
              fixed <span className="text-ok font-medium tabular">{f.fixed}</span>/{f.total} · broke{" "}
              <span className="tabular">{f.broke}</span>
            </span>
            <span className="text-xs text-faint ml-auto">{fmtAgo(f.createdAt, now)}</span>
          </div>
          <div className="flex items-center gap-3 flex-wrap text-xs">
            {f.batchId && (
              <Link href={`/replays/${f.batchId}`} className="text-accent hover:underline">
                Replays →
              </Link>
            )}
            {f.datasetId && (
              <Link href={`/datasets/${f.datasetId}`} className="text-accent hover:underline">
                Regression dataset →
              </Link>
            )}
            {f.promptVersion && (
              <span className="text-muted">
                prompt version <span className="font-mono text-fg">{f.promptVersion}</span>
              </span>
            )}
            {f.note && (
              <span className="text-muted truncate max-w-[360px]">
                {/^https?:\/\//.test(f.note) ? (
                  <a href={f.note} className="text-accent hover:underline" rel="noreferrer">
                    {f.note}
                  </a>
                ) : (
                  f.note
                )}
              </span>
            )}
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted hover:text-fg">The change</summary>
            <div className="mt-2">
              <PromptDiff before={f.before} after={f.edits} />
            </div>
          </details>
          {f.status === "proposed" && (
            <div className="flex flex-col gap-2">
              <span className="text-xs text-muted">
                Apply it with Claude Code (finds the prompt in your repo, edits it, runs the
                regression dataset, opens a PR):
              </span>
              <CopyBlock value={fixCommand(f.id)} label="Apply this fix with Claude Code" />
              <form action={setFixStatusAction} className="flex gap-2 flex-wrap items-center">
                <input type="hidden" name="id" value={f.id} />
                <input
                  name="note"
                  aria-label="PR link or note"
                  placeholder="PR link (optional)"
                  className={`${fieldCls} h-8 flex-1 min-w-[200px]`}
                />
                <button
                  type="submit"
                  name="status"
                  value="applied"
                  className={buttonClass("primary", "sm")}
                >
                  Mark applied
                </button>
                <button
                  type="submit"
                  name="status"
                  value="dismissed"
                  className={buttonClass("ghost", "sm")}
                >
                  Dismiss
                </button>
              </form>
            </div>
          )}
          {f.status !== "proposed" && (
            <form action={setFixStatusAction}>
              <input type="hidden" name="id" value={f.id} />
              <button
                type="submit"
                name="status"
                value="proposed"
                className="text-xs text-muted hover:text-fg"
              >
                Back to proposed
              </button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}
