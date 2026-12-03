import Link from "next/link";
import { DOC_PAGES } from "@/lib/docs";
import { ThemeToggle } from "../theme-toggle";
import { DocsNav } from "./docs-nav";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex-1 flex flex-col">
      <header className="h-12 border-b border-line bg-surface flex items-center gap-4 px-4 sticky top-0 z-10">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="inline-block size-3 rounded-[3px] bg-accent" aria-hidden />
          AgentScope
        </Link>
        <span className="text-faint">Docs</span>
        <ThemeToggle className="ml-auto" />
        <Link href="/login" className="text-muted hover:text-fg">
          Dashboard →
        </Link>
      </header>
      <div className="flex-1 w-full max-w-[1120px] mx-auto flex">
        <DocsNav pages={DOC_PAGES.map(({ slug, title }) => ({ slug, title }))} />
        <main className="flex-1 min-w-0 px-6 md:px-10 py-8">{children}</main>
      </div>
    </div>
  );
}
