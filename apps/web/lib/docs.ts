import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Marked } from "marked";

/** Docs pages, in sidebar order. Rendered from the repo's Markdown at build time. */
export const DOC_PAGES = [
  { slug: "quickstart", title: "Quickstart", file: "docs/guide/quickstart.md" },
  { slug: "tutorial", title: "Tutorial", file: "docs/guide/tutorial.md" },
  { slug: "features", title: "Feature tour", file: "docs/guide/features.md" },
  { slug: "sdk", title: "TypeScript SDK", file: "docs/guide/sdk.md" },
  { slug: "python", title: "Python SDK", file: "sdk-python/README.md" },
  { slug: "ingest-api", title: "Ingest API & OpenTelemetry", file: "docs/guide/ingest-api.md" },
  { slug: "claude", title: "Claude Code & Agent SDK", file: "docs/guide/claude.md" },
  { slug: "tools", title: "Tools, skills & MCP", file: "docs/guide/tools.md" },
  { slug: "dashboard", title: "Dashboard", file: "docs/guide/dashboard.md" },
  { slug: "evals", title: "Datasets & evals", file: "docs/guide/evals.md" },
  { slug: "ci", title: "CLI & CI", file: "docs/guide/ci.md" },
  { slug: "api-mcp", title: "Read API & MCP", file: "docs/guide/api-mcp.md" },
  { slug: "deploy", title: "Deploy", file: "docs/guide/deploy.md" },
  { slug: "security", title: "Security", file: "docs/guide/security.md" },
  { slug: "architecture", title: "Architecture", file: "docs/guide/architecture.md" },
] as const;

export type DocPage = (typeof DOC_PAGES)[number];

// apps/web at build time; the repo root is two levels up.
const ROOT = path.resolve(/* turbopackIgnore: true */ process.cwd(), "../..");
const SLUG_BY_FILE = new Map<string, string>(DOC_PAGES.map((p) => [p.file, p.slug]));
const REPO = "https://github.com/Aditya186-code/agentscope/blob/main";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
/** Heading HTML → plain text for the "On this page" list. */
function plain(html: string) {
  let text = html.replace(/<[^>]+>/g, "");
  // Code spans in headings arrive escaped twice (&amp;lt;): decode until stable.
  for (let prev = ""; prev !== text; ) {
    prev = text;
    text = text.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e] ?? e);
  }
  return text;
}

export function slugify(text: string) {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Guide links (`sdk.md#x`) → `/docs/sdk#x`; other repo files → GitHub. */
export function docHref(href: string, from: string): string {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [file = "", hash] = href.split("#");
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(from), file));
  const slug = SLUG_BY_FILE.get(resolved);
  const anchor = hash ? `#${hash}` : "";
  return slug ? `/docs/${slug}${anchor}` : `${REPO}/${resolved}${anchor}`;
}

export async function renderDoc(page: DocPage) {
  const md = await readFile(path.join(ROOT, page.file), "utf8");
  const headings: { id: string; text: string; depth: number }[] = [];
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = slugify(html);
        if (depth === 2 || depth === 3) headings.push({ id, text: plain(html), depth });
        return `<h${depth} id="${id}"><a href="#${id}">${html}</a></h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const url = docHref(href, page.file);
        const ext = url.startsWith("http") ? ' target="_blank" rel="noreferrer"' : "";
        return `<a href="${url}"${title ? ` title="${title}"` : ""}${ext}>${text}</a>`;
      },
    },
  });
  // Drop the file's own H1: the page renders the title.
  const html = await marked.parse(md.replace(/^# .*\n/, ""));
  return { html, headings };
}
