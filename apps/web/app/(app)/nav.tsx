"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/overview", label: "Overview" },
  { href: "/traces", label: "Traces" },
  { href: "/issues", label: "Issues" },
  { href: "/sessions", label: "Sessions" },
  { href: "/review", label: "Review" },
  { href: "/prompts", label: "Prompts" },
  { href: "/datasets", label: "Datasets" },
  { href: "/experiments", label: "Experiments" },
  { href: "/settings", label: "Settings" },
];

export function Nav({ openIssues = 0 }: { openIssues?: number }) {
  const path = usePathname();
  return (
    <nav className="ml-2 flex gap-0.5 min-w-0 overflow-x-auto [scrollbar-width:none]">
      {LINKS.map((l) => {
        const active = path === l.href || path.startsWith(`${l.href}/`);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`px-2 py-1 rounded-md whitespace-nowrap shrink-0 ${active ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
            aria-current={active ? "page" : undefined}
          >
            {l.label}
            {l.href === "/issues" && openIssues > 0 && (
              <span className="ml-1.5 px-1.5 rounded-full bg-error-soft text-error text-[11px] font-medium tabular">
                {openIssues > 99 ? "99+" : openIssues}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
