import type { IssueKind, IssueStatus } from "@agentscope/db";
import type { Tone } from "@/components/ui";

/** Hard failures read red; "it worked, but badly" reads amber. */
export const KIND_TONE: Record<IssueKind, Tone> = {
  error: "error",
  swallowed_tool_error: "error",
  unknown_tool: "error",
  stuck: "error",
  tool_loop: "warn",
  runaway: "warn",
  truncated: "warn",
  expensive: "warn",
};

/** 14 daily bars, server-rendered SVG (no JS). Empty days are a hairline. */
export function Trend({ days, tone }: { days: { day: string; n: number }[]; tone: Tone }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  const total = days.reduce((a, d) => a + d.n, 0);
  const w = 7;
  const gap = 1;
  const h = 22;
  return (
    <svg
      width={days.length * (w + gap)}
      height={h}
      role="img"
      aria-label={`${total} runs in the last 14 days`}
      className={tone === "error" ? "text-error" : "text-warn"}
    >
      {days.map((d, i) => {
        const bh = d.n ? Math.max(3, (d.n / max) * h) : 1;
        return (
          <rect
            key={d.day}
            x={i * (w + gap)}
            y={h - bh}
            width={w}
            height={bh}
            rx={1}
            className={d.n ? "fill-current" : "fill-line-strong"}
          >
            <title>{`${d.day}: ${d.n}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export const ISSUE_TABS: { status: IssueStatus; label: string }[] = [
  { status: "open", label: "Open" },
  { status: "resolved", label: "Resolved" },
  { status: "ignored", label: "Ignored" },
];

/** Open · Resolved · Ignored · Fixes (fixes live inside Issues, not in the sidebar). */
export const issueTabs = (active: IssueStatus | "fixes", count?: number) => [
  ...ISSUE_TABS.map((t) => ({
    href: t.status === "open" ? "/issues" : `/issues?status=${t.status}`,
    label: t.label,
    active: t.status === active,
    count: t.status === active ? count : undefined,
  })),
  {
    href: "/issues/fixes",
    label: "Fixes",
    active: active === "fixes",
    count: active === "fixes" ? count : undefined,
  },
];
