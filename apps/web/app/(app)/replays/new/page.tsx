import Link from "next/link";
import { systemText } from "@/lib/prompts";
import { MAX_BATCH, pickRuns } from "@/lib/replay-batches";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { startBatchReplayAction } from "../../actions";
import { fieldCls, primaryBtn } from "../../dialog";

export const dynamic = "force-dynamic";

export default async function NewBatchPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string; issue?: string }>;
}) {
  const sp = await searchParams;
  const source = sp.prompt ? `prompt:${sp.prompt}` : sp.issue ? `issue:${sp.issue}` : "";
  const { project } = await requireContext();
  const picked = source ? await pickRuns(project.projectId, source, MAX_BATCH) : null;
  const first = picked?.runs[0];
  const span = first ? await store.getSpan(project.projectId, first.traceId, first.spanId) : null;
  const current = systemText(span?.input);
  const rawModel = (span?.input as { model?: unknown } | undefined)?.model;
  const model = typeof rawModel === "string" ? rawModel : "";

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[760px] mx-auto px-4 py-6 flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <Link href="/replays" className="text-muted hover:text-fg text-[12px]">
            ← Batch replays
          </Link>
          <h1 className="text-[18px] font-semibold tracking-tight">
            Replay runs with a new prompt
          </h1>
          <p className="text-muted">
            Each run is replayed from its first LLM call with your edit, reusing the original tool
            results, and compared with what happened before: fixed, broke, changed or the same.
            Replays call Claude with this project&apos;s key.
          </p>
        </div>
        {!picked || picked.runs.length === 0 ? (
          <p className="text-muted bg-surface border border-line rounded-lg px-4 py-6 text-center">
            No replayable runs found. Start from a version on the{" "}
            <Link href="/prompts" className="text-accent hover:underline">
              Prompts
            </Link>{" "}
            page or from an{" "}
            <Link href="/issues" className="text-accent hover:underline">
              issue
            </Link>
            .
          </p>
        ) : (
          <form action={startBatchReplayAction} className="flex flex-col gap-4">
            <input type="hidden" name="source" value={source} />
            <p className="text-[13px]">
              From <span className="font-medium">{picked.label}</span>:{" "}
              <span className="tabular">{picked.runs.length}</span> recent run
              {picked.runs.length === 1 ? "" : "s"} with an LLM call.
            </p>
            <label className="flex flex-col gap-1" htmlFor="br-system">
              <span className="text-[12px] text-muted">System prompt (edit it)</span>
              <textarea
                id="br-system"
                name="system"
                required
                rows={10}
                defaultValue={current}
                className={`${fieldCls} py-2 font-mono text-[12px] leading-relaxed`}
              />
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1" htmlFor="br-model">
                <span className="text-[12px] text-muted">Model (optional)</span>
                <input
                  id="br-model"
                  name="model"
                  placeholder={model || "same as original"}
                  className={`${fieldCls} h-8 w-56 font-mono`}
                />
              </label>
              <label className="flex flex-col gap-1" htmlFor="br-n">
                <span className="text-[12px] text-muted">Runs</span>
                <select
                  id="br-n"
                  name="n"
                  defaultValue={String(Math.min(20, picked.runs.length))}
                  className={`${fieldCls} h-8`}
                >
                  {[5, 10, 20, 50]
                    .filter((x) => x <= Math.max(5, picked.runs.length))
                    .map((x) => (
                      <option key={x} value={x}>
                        {Math.min(x, picked.runs.length)}
                      </option>
                    ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 flex-1 min-w-[200px]" htmlFor="br-name">
                <span className="text-[12px] text-muted">Name (optional)</span>
                <input
                  id="br-name"
                  name="name"
                  placeholder="Ask for the order number first"
                  className={`${fieldCls} h-8`}
                />
              </label>
            </div>
            <button type="submit" className={`${primaryBtn} h-9 self-start`}>
              ↻ Replay runs
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
