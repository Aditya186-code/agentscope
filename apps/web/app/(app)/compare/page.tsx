import Link from "next/link";
import { notFound } from "next/navigation";
import { type CompareSide, type CompareStep, compareTraces } from "@/lib/compare";
import { fmtCost, fmtDuration, fmtTokens } from "@/lib/format";
import { store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { AutoRefresh } from "../auto-refresh";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; cls: string }> = {
  running: { label: "Running…", cls: "text-muted" },
  completed: { label: "Completed", cls: "text-ok" },
  diverged: { label: "Diverged", cls: "text-warn" },
  max_turns: { label: "Hit turn limit", cls: "text-warn" },
  error: { label: "Failed", cls: "text-error" },
};

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; b?: string }>;
}) {
  const { a, b } = await searchParams;
  if (!a || !b) notFound();
  const { project } = await requireContext();
  const [orig, replay] = await Promise.all([
    store.getTrace(project.projectId, a),
    store.getTrace(project.projectId, b),
  ]);
  if (orig.length === 0) notFound();
  // The replay root is written as soon as the job starts; until then show "queued".
  const c = replay.length ? compareTraces(orig, replay) : null;
  const status = STATUS[c?.status ?? "running"] ?? STATUS.error;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {(!c || c.status === "running") && <AutoRefresh ms={1500} />}
      <div className="flex items-center gap-3 px-4 h-11 border-b border-line">
        <h1 className="font-semibold text-[14px]">Compare replay</h1>
        <span className={`text-[12px] font-medium ${status?.cls}`}>
          {c ? status?.label : "Queued…"}
        </span>
        {c?.reason && <span className="text-muted text-[12px] truncate">{c.reason}</span>}
        <span className="ml-auto flex gap-3 text-[12px]">
          <Link href={`/traces/${encodeURIComponent(a)}`} className="text-accent hover:underline">
            Original trace
          </Link>
          {c && (
            <Link href={`/traces/${encodeURIComponent(b)}`} className="text-accent hover:underline">
              Replay trace
            </Link>
          )}
        </span>
      </div>
      {c ? (
        <div className="flex-1 overflow-auto">
          {c.sharedSteps > 0 && (
            <p className="px-4 pt-3 text-faint text-[12px]">
              {c.sharedSteps} earlier step{c.sharedSteps === 1 ? "" : "s"} identical in both runs
              (not shown).
            </p>
          )}
          <div className="grid grid-cols-2 gap-px bg-line border-y border-line mt-3">
            <Column title="Original" side={c.original} />
            <Column title="Replay" side={c.replay} other={c.original} />
          </div>
        </div>
      ) : (
        <div className="flex-1 grid place-items-center text-muted">
          Waiting for the worker to start the replay…
        </div>
      )}
    </div>
  );
}

function delta(a: number | null, b: number | null, fmt: (n: number) => string) {
  if (a == null || b == null || a === b) return null;
  const up = b > a;
  return (
    <span className={`ml-1 text-[11px] ${up ? "text-error" : "text-ok"}`}>
      {up ? "+" : "−"}
      {fmt(Math.abs(b - a))}
    </span>
  );
}

function Column({ title, side, other }: { title: string; side: CompareSide; other?: CompareSide }) {
  return (
    <section className="bg-bg flex flex-col min-w-0">
      <header className="px-4 py-2 flex items-baseline gap-4 border-b border-line text-[12px]">
        <h2 className="font-semibold text-[13px]">{title}</h2>
        <span className="text-muted font-mono tabular">
          {fmtTokens(side.tokens)} tok
          {other && delta(other.tokens, side.tokens, fmtTokens)}
        </span>
        <span className="text-muted font-mono tabular">
          {fmtCost(side.costUsd)}
          {other && delta(other.costUsd, side.costUsd, fmtCost)}
        </span>
        <span className="text-muted font-mono tabular">
          {fmtDuration(side.durationMs)}
          {other && delta(other.durationMs, side.durationMs, fmtDuration)}
        </span>
      </header>
      <ol className="flex flex-col">
        {side.steps.map((s) => (
          <Step key={s.id} step={s} />
        ))}
      </ol>
      <div className="px-4 py-3 border-t border-line mt-auto">
        <div className="text-[11px] uppercase tracking-wider text-faint mb-1">Final output</div>
        <pre className="whitespace-pre-wrap break-words text-[13px] font-sans">
          {side.final || <span className="text-faint">—</span>}
        </pre>
      </div>
    </section>
  );
}

function Step({ step }: { step: CompareStep }) {
  return (
    <li className="px-4 py-2.5 border-b border-line last:border-b-0">
      <div className="flex items-center gap-2 text-[12px]">
        <span
          className={`font-mono text-[10px] uppercase px-1.5 rounded ${step.type === "llm" ? "bg-accent-soft text-accent" : "bg-raised text-muted"}`}
        >
          {step.type}
        </span>
        <span className="font-medium truncate">{step.type === "llm" ? step.model : step.name}</span>
        {step.error && <span className="text-error font-mono text-[11px]">error</span>}
        {step.note && (
          <span
            className={`text-[11px] ${step.note === "not in original run" ? "text-warn" : "text-faint"}`}
          >
            {step.note}
          </span>
        )}
        <span className="ml-auto text-faint font-mono tabular text-[11px] whitespace-nowrap">
          {step.type === "llm" && `${fmtTokens(step.tokens)} tok · ${fmtCost(step.costUsd)} · `}
          {fmtDuration(step.durationMs)}
        </span>
      </div>
      {step.text && (
        <pre className="mt-1.5 whitespace-pre-wrap break-words text-[12px] text-muted font-mono max-h-48 overflow-auto">
          {step.text}
        </pre>
      )}
    </li>
  );
}
