"use client";

/**
 * Saved views: named Traces URLs, kept per project in this browser (localStorage).
 * A few built-ins cover the common triage questions.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type View = { name: string; href: string };

const BUILT_IN: View[] = [
  { name: "Errors in the last hour", href: "/traces?status=error&range=1h" },
  { name: "Errors today", href: "/traces?status=error&range=24h" },
  { name: "Slow (≥ 10 s)", href: "/traces?dur=10" },
  { name: "Expensive (≥ $0.05)", href: "/traces?cost=0.05" },
];

const keyFor = (projectId: string) => `as_views:${projectId}`;

function read(projectId: string): View[] {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(projectId)) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.name === "string") : [];
  } catch {
    return [];
  }
}

export function SavedViews({
  projectId,
  href,
  active,
}: {
  projectId: string;
  href: string;
  active: boolean;
}) {
  const [views, setViews] = useState<View[]>([]);
  const [naming, setNaming] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => setViews(read(projectId)), [projectId]);

  const save = (next: View[]) => {
    setViews(next);
    try {
      localStorage.setItem(keyFor(projectId), JSON.stringify(next));
    } catch {
      // Storage full or blocked: the view lives until reload.
    }
  };
  const close = () => {
    if (menu.current) menu.current.open = false;
    setNaming(false);
  };
  const current = [...BUILT_IN, ...views].find((v) => v.href === href);

  return (
    <details
      ref={menu}
      className="relative"
      onKeyDown={(e) => e.key === "Escape" && close()}
      onToggle={(e) => !e.currentTarget.open && setNaming(false)}
    >
      <summary
        className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-md border text-[13px] cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden ${
          current
            ? "border-accent text-accent bg-accent-soft"
            : "border-line bg-surface text-muted hover:text-fg"
        }`}
      >
        {current ? current.name : "Views"}
        <span aria-hidden className="text-[10px]">
          ▾
        </span>
      </summary>
      <div className="absolute right-0 top-full mt-1 z-30 w-64 rounded-panel border border-line bg-surface shadow-lg p-1 text-[13px]">
        <Group title="Quick views">
          {BUILT_IN.map((v) => (
            <Item key={v.href} view={v} on={v.href === href} onPick={close} />
          ))}
        </Group>
        {views.length > 0 && (
          <Group title="Saved">
            {views.map((v) => (
              <Item
                key={v.name}
                view={v}
                on={v.href === href}
                onPick={close}
                onDelete={() => save(views.filter((x) => x.name !== v.name))}
              />
            ))}
          </Group>
        )}
        <div className="border-t border-line mt-1 pt-1">
          {naming ? (
            <form
              className="flex gap-1 p-1"
              onSubmit={(e) => {
                e.preventDefault();
                const name = String(new FormData(e.currentTarget).get("name") ?? "")
                  .trim()
                  .slice(0, 60);
                if (!name) return;
                save([...views.filter((x) => x.name !== name), { name, href }]);
                close();
              }}
            >
              <label htmlFor="view-name" className="sr-only">
                View name
              </label>
              <input
                id="view-name"
                name="name"
                // biome-ignore lint/a11y/noAutofocus: opened on purpose by "Save current view"
                autoFocus
                placeholder="Name this view"
                className="flex-1 min-w-0 h-7 px-2 rounded border border-line bg-bg outline-none focus:border-accent"
              />
              <button
                type="submit"
                className="h-7 px-2 rounded bg-accent text-on-accent font-medium"
              >
                Save
              </button>
            </form>
          ) : (
            <button
              type="button"
              disabled={!active || !!current}
              onClick={() => setNaming(true)}
              className="w-full text-left px-2 h-8 rounded hover:bg-raised disabled:text-faint disabled:hover:bg-transparent"
              title={!active ? "Add a filter first" : current ? "Already saved" : undefined}
            >
              + Save current view
            </button>
          )}
        </div>
      </div>
    </details>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="py-1">
      <div className="px-2 pb-1 text-2xs uppercase tracking-wider text-faint">{title}</div>
      {children}
    </div>
  );
}

function Item({
  view,
  on,
  onPick,
  onDelete,
}: {
  view: View;
  on: boolean;
  onPick: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      className={`flex items-center rounded ${on ? "bg-accent-soft text-accent" : "hover:bg-raised"}`}
    >
      <Link
        href={view.href}
        onClick={onPick}
        className="flex-1 px-2 h-8 flex items-center truncate"
      >
        {view.name}
      </Link>
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete view ${view.name}`}
          className="px-2 h-8 text-faint hover:text-error"
        >
          ×
        </button>
      )}
    </div>
  );
}
