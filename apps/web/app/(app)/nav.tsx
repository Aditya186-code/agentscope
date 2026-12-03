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

/** `issuesBadge`: server-rendered open-issue count, streamed in a Suspense boundary. */
export function Nav({ issuesBadge }: { issuesBadge?: React.ReactNode }) {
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
            {l.href === "/issues" && issuesBadge}
          </Link>
        );
      })}
    </nav>
  );
}
