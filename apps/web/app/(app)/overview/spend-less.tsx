import { customPrices } from "@agentscope/db";
import { costAdvice } from "@agentscope/pricing";
import Link from "next/link";
import { fmtCost } from "@/lib/format";
import { db, store } from "@/lib/server";

const DAYS = 7;
const KIND_LABEL = {
  enable_cache: "Prompt caching",
  stabilize_prefix: "Prompt caching",
  unused_cache_writes: "Prompt caching",
  smaller_model: "Model choice",
} as const;

/** "How to spend less": cache stats + concrete tips from the last 7 days. Streams in after the charts. */
export async function SpendLess({ projectId }: { projectId: string }) {
  const [rows, prices] = await Promise.all([
    store.getLlmUsage(projectId, new Date(Date.now() - DAYS * 86_400_000)),
    customPrices(db, projectId),
  ]);
  if (rows.length === 0) return null;
  const a = costAdvice(rows, DAYS, prices);
  const total = a.tips.reduce((s, t) => s + t.monthlySavingsUsd, 0);

  return (
    <section aria-labelledby="spend-less" className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3 flex-wrap">
        <h2 id="spend-less" className="text-[14px] font-semibold">
          Spend less
        </h2>
        <span className="text-muted text-[12px]">
          Last {DAYS} days: {fmtCost(a.costUsd)} on LLM calls · {Math.round(a.hitRate * 100)}% of
          prompt tokens from cache · caching saved {fmtCost(a.savedUsd)}
        </span>
        {total > 0 && (
          <span className="ml-auto text-[12px] text-ok">
            Up to {fmtCost(total)} / month in the tips below
          </span>
        )}
      </div>

      {a.tips.length === 0 ? (
        <p className="text-muted text-[13px] bg-surface border border-line rounded-lg px-4 py-3">
          Nothing to fix: no long uncached prompts, wasted cache writes or oversized models in the
          last {DAYS} days.
        </p>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {a.tips.map((t) => (
            <li
              key={`${t.kind}:${t.model}:${t.promptVersion}`}
              className="bg-surface border border-line rounded-lg px-4 py-3 flex flex-col gap-1.5"
            >
              <div className="flex items-center gap-2">
                <span className="text-[11px] uppercase tracking-wider text-faint">
                  {KIND_LABEL[t.kind]}
                </span>
                <span className="ml-auto font-mono tabular text-ok text-[13px]">
                  ~{fmtCost(t.monthlySavingsUsd)}/mo
                </span>
              </div>
              <p className="font-medium">{t.title}</p>
              <p className="text-muted text-[12px] leading-relaxed">{t.detail}</p>
              {t.promptVersion && (
                <Link
                  href={`/traces?prompt=${encodeURIComponent(t.promptVersion)}`}
                  className="text-[12px] text-accent hover:underline self-start"
                >
                  See these runs →
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      <table className="w-full text-[13px] bg-surface border border-line rounded-lg overflow-hidden">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="font-medium px-4 py-2">Model</th>
            <th className="font-medium py-2 pr-4 text-right">Calls</th>
            <th className="font-medium py-2 pr-4 text-right">Cost</th>
            <th className="font-medium py-2 pr-4 text-right">Cache hit</th>
            <th className="font-medium py-2 pr-4 text-right">Saved by cache</th>
          </tr>
        </thead>
        <tbody>
          {a.models.slice(0, 8).map((m) => (
            <tr key={m.model} className="border-t border-line">
              <td className="px-4 py-2 font-mono text-[12px]">{m.model}</td>
              <td className="py-2 pr-4 text-right font-mono tabular">
                {m.calls.toLocaleString("en-US")}
              </td>
              <td className="py-2 pr-4 text-right font-mono tabular">{fmtCost(m.costUsd)}</td>
              <td className="py-2 pr-4 text-right font-mono tabular">
                {Math.round(m.hitRate * 100)}%
              </td>
              <td className="py-2 pr-4 text-right font-mono tabular text-muted">
                {fmtCost(m.savedUsd)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
