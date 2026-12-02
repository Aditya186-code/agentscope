import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { DOC_PAGES, docHref, renderDoc, slugify } = await import("./docs");

describe("docs", () => {
  it("rewrites guide links to /docs and other repo files to GitHub", () => {
    expect(docHref("sdk.md#redaction", "docs/guide/quickstart.md")).toBe("/docs/sdk#redaction");
    expect(docHref("../../sdk-python/README.md", "docs/guide/sdk.md")).toBe("/docs/python");
    expect(docHref("../../ROADMAP.md", "docs/guide/sdk.md")).toMatch(/\/blob\/main\/ROADMAP\.md$/);
    expect(docHref("https://x.dev/a", "docs/guide/sdk.md")).toBe("https://x.dev/a");
    expect(docHref("#limits", "docs/guide/sdk.md")).toBe("#limits");
  });

  it("slugs headings like GitHub", () => {
    expect(slugify("<code>POST /v1/traces</code> (OpenTelemetry)")).toBe(
      "post-v1traces-opentelemetry",
    );
  });

  it("renders every page with ids on headings and no broken guide links", async () => {
    const slugs = new Set<string>(DOC_PAGES.map((p) => p.slug));
    for (const page of DOC_PAGES) {
      const { html, headings } = await renderDoc(page);
      expect(html.length).toBeGreaterThan(200);
      for (const h of headings) expect(html).toContain(`id="${h.id}"`);
      const broken = [...html.matchAll(/href="\/docs\/([a-z-]+)/g)]
        .map((m) => m[1] as string)
        .filter((slug) => !slugs.has(slug));
      expect(broken, page.slug).toEqual([]);
      expect(headings.map((h) => h.text).filter((t) => /&(lt|gt|amp);/.test(t))).toEqual([]);
    }
  });
});
