import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOC_PAGES, renderDoc } from "@/lib/docs";

// Rendered once at build time from the repo's Markdown: zero client JS, served as static HTML.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return DOC_PAGES.map((p) => ({ slug: p.slug }));
}

const find = (slug: string) => DOC_PAGES.find((p) => p.slug === slug);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const page = find((await params).slug);
  return { title: page ? `${page.title} · AgentScope docs` : "AgentScope docs" };
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = find(slug);
  if (!page) notFound();
  const { html, headings } = await renderDoc(page);
  const i = DOC_PAGES.indexOf(page);
  const prev = DOC_PAGES[i - 1];
  const next = DOC_PAGES[i + 1];
  return (
    <div className="flex gap-10">
      <article className="min-w-0 flex-1 max-w-[760px]">
        <h1 className="text-[26px] font-semibold tracking-tight mb-4">{page.title}</h1>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own Markdown, rendered at build time */}
        <div className="doc" dangerouslySetInnerHTML={{ __html: html }} />
        <div className="flex justify-between gap-4 mt-12 pt-6 border-t border-line">
          {prev ? (
            <Link href={`/docs/${prev.slug}`} className="text-accent hover:underline">
              ← {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link href={`/docs/${next.slug}`} className="text-accent hover:underline">
              {next.title} →
            </Link>
          )}
        </div>
      </article>
      {headings.length > 2 && (
        <aside className="hidden xl:block w-52 shrink-0 sticky top-20 self-start text-[12px]">
          <p className="text-faint uppercase tracking-wider text-[11px] mb-2">On this page</p>
          <ul className="flex flex-col gap-1">
            {headings.map((h) => (
              <li key={h.id} className={h.depth === 3 ? "pl-3" : ""}>
                <a href={`#${h.id}`} className="text-muted hover:text-fg">
                  {h.text}
                </a>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}
