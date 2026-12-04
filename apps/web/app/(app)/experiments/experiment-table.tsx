"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { buttonClass } from "@/components/ui";
import { fmtDelta, fmtScore, scoreTone } from "@/lib/eval-format";

export interface ExperimentRow {
  id: string;
  /** Previous run on the same dataset (auto baseline). */
  baselineId: string | null;
  /** Overall score change vs the baseline, 0–1 scale. */
  delta: number | null;
  name: string;
  datasetName: string | null;
  ref: string | null;
  items: number;
  errors: number;
  overall: number | null;
  scores: [string, number][];
  cost: string;
  p50: string;
  ago: string;
}

/** Experiments list; tick two rows to compare them (older = A, newer = B). */
export function ExperimentTable({ rows }: { rows: ExperimentRow[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-2)));
  const compare = () => {
    // Rows are newest first: the lower one in the list is the baseline (A).
    const [b, a] = rows.filter((r) => picked.includes(r.id)).map((r) => r.id);
    router.push(`/experiments/compare?a=${a}&b=${b}`);
  };

  return (
    <>
      <div className="flex items-center gap-3 px-6 h-11 border-b border-line text-xs">
        <span className="text-muted">
          {picked.length === 2 ? "Ready to compare" : "Tick two experiments to compare them"}
        </span>
        <button
          type="button"
          disabled={picked.length !== 2}
          onClick={compare}
          className={buttonClass("primary", "sm", "ml-auto")}
        >
          Compare A ↔ B
        </button>
      </div>
      <div className="flex-1 overflow-auto">
        <table className="w-full min-w-[860px] border-collapse">
          <thead className="sticky top-0 bg-bg z-10">
            <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
              <th className="pl-6 pr-2 py-2 w-10" aria-label="Select" />
              <th className="font-medium py-2 pr-4">Experiment</th>
              <th className="font-medium py-2 pr-4">Dataset</th>
              <th className="font-medium py-2 pr-4 text-right">Score</th>
              <th className="font-medium py-2 pr-4">vs previous</th>
              <th className="font-medium py-2 pr-4">Scorers</th>
              <th className="font-medium py-2 pr-4 text-right">Items</th>
              <th className="font-medium py-2 pr-4 text-right">Cost</th>
              <th className="font-medium py-2 pr-4 text-right">p50</th>
              <th className="font-medium py-2 pr-4 text-right">Created</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={`border-t border-line hover:bg-raised ${picked.includes(r.id) ? "bg-accent-soft" : ""}`}
              >
                <td className="pl-6 pr-2 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.name}`}
                    checked={picked.includes(r.id)}
                    onChange={() => toggle(r.id)}
                    className="accent-[var(--color-accent)]"
                  />
                </td>
                <td className="py-2 pr-4 whitespace-nowrap">
                  <Link href={`/experiments/${r.id}`} className="font-medium hover:text-accent">
                    {r.name}
                  </Link>
                  {r.ref && <span className="ml-2 text-faint font-mono text-[11px]">{r.ref}</span>}
                </td>
                <td className="py-2 pr-4 text-muted">{r.datasetName ?? "—"}</td>
                <td
                  className={`py-2 pr-4 text-right font-mono tabular font-medium ${scoreTone(r.overall)}`}
                >
                  {fmtScore(r.overall)}
                </td>
                <td className="py-2 pr-4 whitespace-nowrap text-xs">
                  {r.baselineId ? (
                    <Link
                      href={`/experiments/compare?a=${r.baselineId}&b=${r.id}`}
                      className="inline-flex items-center gap-1.5 hover:underline"
                      title="Compare with the previous run on this dataset"
                    >
                      <span
                        className={`font-mono tabular font-medium ${
                          r.delta == null || Math.abs(r.delta) < 1e-9
                            ? "text-muted"
                            : r.delta > 0
                              ? "text-ok"
                              : "text-error"
                        }`}
                      >
                        {r.delta == null ? "—" : `${fmtDelta(r.delta)} pts`}
                      </span>
                      <span className="text-accent">compare →</span>
                    </Link>
                  ) : (
                    <span className="text-faint">first run</span>
                  )}
                </td>
                <td className="py-2 pr-4">
                  <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px]">
                    {r.scores.map(([name, v]) => (
                      <span key={name} className="whitespace-nowrap">
                        <span className="text-faint">{name}</span>{" "}
                        <span className={`font-mono tabular ${scoreTone(v)}`}>{fmtScore(v)}</span>
                      </span>
                    ))}
                  </span>
                </td>
                <td className="py-2 pr-4 text-right font-mono tabular">
                  {r.items}
                  {r.errors > 0 && <span className="text-error ml-1">({r.errors} err)</span>}
                </td>
                <td className="py-2 pr-4 text-right font-mono tabular">{r.cost}</td>
                <td className="py-2 pr-4 text-right font-mono tabular text-muted">{r.p50}</td>
                <td className="py-2 pr-4 text-right text-muted whitespace-nowrap">{r.ago}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
