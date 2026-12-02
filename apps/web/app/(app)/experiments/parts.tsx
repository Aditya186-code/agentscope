import type { Score } from "@agentscope/schema";
import { fmtScore, scoreTone } from "@/lib/eval-format";

const MAX = 4000;
/** Text for a result cell: strings as-is, other values as compact JSON, capped. */
export function asText(v: unknown, max = MAX): string {
  if (v == null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 1);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function Tile({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <div className="flex flex-col px-4 py-2.5 border-r border-line last:border-r-0 min-w-[110px]">
      <span className="text-[11px] uppercase tracking-wider text-faint">{k}</span>
      <span className={`text-[18px] font-semibold font-mono tabular ${tone ?? ""}`}>{v}</span>
    </div>
  );
}

/** Scores as "name 100%" chips; the reason is the tooltip. */
export function ScoreChips({ scores }: { scores: Record<string, Score> | null | undefined }) {
  const entries = Object.entries(scores ?? {});
  if (entries.length === 0) return <span className="text-faint">—</span>;
  return (
    <span className="flex flex-col gap-0.5 text-[12px]">
      {entries.map(([name, s]) => (
        <span key={name} className="whitespace-nowrap" title={s.reason}>
          <span className="text-faint">{name}</span>{" "}
          <span className={`font-mono tabular ${scoreTone(s.score)}`}>{fmtScore(s.score)}</span>
        </span>
      ))}
    </span>
  );
}

/** A cell with a short preview; click to expand to the full value. */
export function Cell({ value, error }: { value: unknown; error?: string | null }) {
  if (error) return <span className="text-error font-mono text-[12px]">{asText(error, 300)}</span>;
  const full = asText(value);
  if (!full) return <span className="text-faint">—</span>;
  if (full.length <= 160) return <span className="whitespace-pre-wrap break-words">{full}</span>;
  return (
    <details>
      <summary className="cursor-pointer list-none">
        <span className="break-words">{full.slice(0, 160)}…</span>
      </summary>
      <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[12px] text-muted max-h-72 overflow-auto">
        {full}
      </pre>
    </details>
  );
}
