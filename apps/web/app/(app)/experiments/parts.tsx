import type { Score } from "@agentscope/schema";
import { fmtScore, scoreTone } from "@/lib/eval-format";

const MAX = 4000;
/** Text for a result cell: strings as-is, `{message: "…"}` as its text, else compact JSON, capped. */
export function asText(v: unknown, max = MAX): string {
  if (v == null) return "";
  const vals = v && typeof v === "object" && !Array.isArray(v) ? Object.values(v) : null;
  const only = vals?.length === 1 && typeof vals[0] === "string" ? vals[0] : null;
  const s = typeof v === "string" ? v : (only ?? JSON.stringify(v, null, 1));
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function Tile({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <div className="flex flex-col px-5 py-3 border-r border-line last:border-r-0 min-w-[110px]">
      <span className="text-2xs uppercase tracking-wider text-faint">{k}</span>
      <span className={`text-lg font-semibold tabular ${tone ?? ""}`}>{v}</span>
    </div>
  );
}

/** Scores as "name 100%" chips that wrap inside their column; the reason is the tooltip. */
export function ScoreChips({ scores }: { scores: Record<string, Score> | null | undefined }) {
  const entries = Object.entries(scores ?? {});
  if (entries.length === 0) return <span className="text-faint">—</span>;
  return (
    <span className="flex flex-col gap-0.5 text-xs min-w-0">
      {entries.map(([name, s]) => (
        <span key={name} className="flex items-baseline gap-1 min-w-0" title={s.reason ?? name}>
          <span className="text-faint truncate">{name}</span>
          <span className={`font-mono tabular shrink-0 ${scoreTone(s.score)}`}>
            {fmtScore(s.score)}
          </span>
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
