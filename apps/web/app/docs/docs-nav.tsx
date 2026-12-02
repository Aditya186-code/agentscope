import Link from "next/link";

export function DocsNav({ pages }: { pages: { slug: string; title: string }[] }) {
  return (
    <nav
      aria-label="Docs"
      className="hidden md:flex flex-col gap-0.5 w-52 shrink-0 py-8 pl-4 pr-2 sticky top-12 self-start"
    >
      {pages.map((p) => (
        <Link
          key={p.slug}
          href={`/docs/${p.slug}`}
          className="px-2 py-1.5 rounded-md text-muted hover:text-fg hover:bg-raised"
        >
          {p.title}
        </Link>
      ))}
    </nav>
  );
}
