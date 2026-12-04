import {
  judgeAgreement,
  listDatasets,
  nextReview,
  onlineScoresForTrace,
  recentReviews,
  reviewCounts,
} from "@agentscope/db";
import type { Metadata } from "next";
import Link from "next/link";
import { fmtAgo, fmtDuration } from "@/lib/format";
import { rootRun } from "@/lib/reviews";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { messageText } from "@/lib/sessions";
import { FillQueue, ReviewActions } from "./review-panel";

export const metadata: Metadata = { title: "Review · AgentScope" };
export const dynamic = "force-dynamic";

/** Text of a payload for reading: the message text, else compact JSON. */
function readable(v: unknown, max = 6000): string {
  const text = messageText(v) || (v == null ? "" : JSON.stringify(v, null, 2));
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export default async function ReviewPage() {
  const { project } = await requireContext();
  const pid = project.projectId;
  const [item, counts, recent, datasets, agreement] = await Promise.all([
    nextReview(db, pid),
    reviewCounts(db, pid),
    recentReviews(db, pid, 10),
    listDatasets(db, pid),
    judgeAgreement(db, pid),
  ]);
  const [run, scores] = item
    ? await Promise.all([rootRun(pid, item.traceId), onlineScoresForTrace(db, pid, item.traceId)])
    : [null, []];
  const root = run?.root;
  const now = Date.now();

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[920px] mx-auto px-6 py-6 flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline gap-3 flex-wrap">
            <h1 className="text-lg font-semibold tracking-tight">Review</h1>
            <span className="text-muted tabular" id="review-counts">
              {counts.pending} to review · {counts.good} good · {counts.bad} bad
            </span>
          </div>
          <p className="text-muted">
            Grade real runs by hand. Graded runs can feed a dataset, and your verdicts check how far
            to trust the online judges.
          </p>
        </div>

        <FillQueue />

        {item ? (
          <section
            className="border border-line rounded-panel bg-surface p-4 flex flex-col gap-3 shadow-panel"
            aria-label="Run to review"
          >
            <div className="flex items-center gap-2 text-[12px] text-muted flex-wrap">
              <span className="px-1.5 rounded-full border border-line">{item.reason}</span>
              {root ? (
                <>
                  <span className="font-medium text-fg">{root.name}</span>
                  <span>{fmtAgo(root.startTime, now)}</span>
                  {root.status === "error" && <span className="text-error">failed</span>}
                  <span className="font-mono tabular">
                    {fmtDuration(
                      root.endTime && root.startTime
                        ? root.endTime.getTime() - root.startTime.getTime()
                        : null,
                    )}
                  </span>
                  <span className="font-mono tabular">{run?.spanCount} spans</span>
                </>
              ) : (
                <span className="text-error">This run is no longer stored. Skip or judge it.</span>
              )}
              <Link
                href={`/traces/${item.traceId}`}
                prefetch={false}
                className="ml-auto hover:text-accent"
              >
                Open run →
              </Link>
            </div>
            {root && (
              <>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-faint uppercase tracking-wide">Input</span>
                  <div className="rounded-lg px-3 py-2 whitespace-pre-wrap break-words bg-accent-soft max-h-[40vh] overflow-auto">
                    {readable(root.input) || <span className="text-faint">(no input)</span>}
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-faint uppercase tracking-wide">Output</span>
                  <div
                    className={`rounded-lg px-3 py-2 whitespace-pre-wrap break-words border max-h-[40vh] overflow-auto ${root.status === "error" ? "border-error" : "border-line bg-surface"}`}
                  >
                    {readable(root.output) ||
                      (root.errorMessage ? (
                        <span className="text-error">{root.errorMessage.split("\n")[0]}</span>
                      ) : (
                        readable(run?.answer) || <span className="text-faint">(no output)</span>
                      ))}
                  </div>
                </div>
              </>
            )}
            {scores.length > 0 && (
              <div className="flex gap-2 flex-wrap text-[12px]">
                {scores.map((s) => (
                  <span
                    key={s.rule}
                    title={s.reason ?? undefined}
                    className={`px-1.5 rounded-full border ${s.score < 0.5 ? "border-error text-error" : "border-line text-muted"}`}
                  >
                    {s.rule} {Math.round(s.score * 100)}%
                  </span>
                ))}
              </div>
            )}
            <p className="flex items-center gap-3 text-xs text-faint">
              <span>
                <kbd>g</kbd> good
              </span>
              <span>
                <kbd>b</kbd> bad
              </span>
              <span>
                <kbd>n</kbd> note
              </span>
              <span>
                <kbd>s</kbd> skip
              </span>
            </p>
            <ReviewActions
              key={item.id}
              id={item.id}
              datasets={datasets.map((d) => ({ id: d.id, name: d.name }))}
            />
          </section>
        ) : (
          <section className="border border-dashed border-line-strong rounded-panel p-6 text-center text-muted">
            Nothing to review. Add failed runs, low-scoring runs or a random sample above, or press
            “Review later” on any run.
          </section>
        )}

        {agreement.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-[14px] font-semibold">Judges vs reviewers</h2>
            <p className="text-[12px] text-muted max-w-[65ch]">
              How often each online-scoring rule (pass = 50% or more) agrees with your verdicts on
              the same runs. Under about 80%, tighten the rule&apos;s rubric before trusting it.
            </p>
            <ul className="flex flex-wrap gap-2 text-[13px]" id="judge-agreement">
              {agreement.map((a) => {
                const pct = Math.round((a.agree / a.reviewed) * 100);
                return (
                  <li
                    key={a.rule}
                    className={`px-2 py-1 rounded-md border ${pct >= 80 ? "border-ok" : "border-warn"}`}
                  >
                    {a.rule}: <span className="tabular font-medium">{pct}%</span>{" "}
                    <span className="text-muted">
                      ({a.agree}/{a.reviewed} runs)
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {recent.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-[14px] font-semibold">Recently reviewed</h2>
            <ul className="border border-line rounded-lg divide-y divide-line text-[13px]">
              {recent.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2 min-w-0">
                  <span
                    className={`w-10 shrink-0 font-medium ${r.verdict === "good" ? "text-ok" : "text-error"}`}
                  >
                    {r.verdict}
                  </span>
                  <span className="truncate text-muted flex-1">{r.note ?? ""}</span>
                  <span className="text-faint text-[12px] shrink-0">
                    {r.reviewedBy} · {fmtAgo(r.reviewedAt, now)}
                  </span>
                  <Link
                    href={`/traces/${r.traceId}`}
                    prefetch={false}
                    className="text-muted hover:text-accent shrink-0"
                  >
                    run →
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-xs text-faint">
          “Also add to” saves the run&apos;s input to a dataset: a good run with its output as the
          expected answer, a bad run with your note as the expected answer. Keys pause while you
          type a note.
        </p>
      </div>
    </div>
  );
}
