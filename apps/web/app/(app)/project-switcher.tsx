"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createProjectAction, switchProjectAction } from "./actions";

interface P {
  projectId: string;
  projectName: string;
  orgName: string;
}

export function ProjectSwitcher({ current, projects }: { current: P; projects: P[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)
      ) {
        setOpen(false);
        setAdding(false);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  const go = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        setError(res.error ?? "That didn't work. Try again.");
        return;
      }
      setOpen(false);
      setAdding(false);
      setName("");
      router.push("/traces");
      router.refresh();
    });

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-raised min-w-0"
      >
        <span className="text-muted truncate max-w-[140px] hidden xl:inline">
          {current.orgName}
        </span>
        <span className="text-faint hidden xl:inline">/</span>
        <span className="truncate max-w-[140px]">{current.projectName}</span>
        <span className="text-faint text-[10px]">▾</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-9 z-30 w-[260px] bg-surface border border-line rounded-lg shadow-lg p-1"
        >
          <p className="px-2 pt-1.5 pb-1 text-[11px] uppercase tracking-wider text-faint">
            Projects
          </p>
          {projects.map((p) => (
            <button
              key={p.projectId}
              type="button"
              role="menuitem"
              disabled={pending}
              onClick={() =>
                p.projectId === current.projectId
                  ? setOpen(false)
                  : go(() => switchProjectAction(p.projectId))
              }
              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-raised flex items-center gap-2"
            >
              <span
                className={`size-1.5 rounded-full ${p.projectId === current.projectId ? "bg-accent" : "bg-transparent"}`}
              />
              <span className="truncate">{p.projectName}</span>
              <span className="ml-auto text-faint text-[11px] truncate max-w-[90px]">
                {p.orgName}
              </span>
            </button>
          ))}
          <div className="border-t border-line mt-1 pt-1">
            {adding ? (
              <form
                className="flex flex-col gap-2 p-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  setError(null);
                  go(() => createProjectAction(name));
                }}
              >
                <label htmlFor="new-project" className="text-[12px] text-muted">
                  New project name
                </label>
                <input
                  id="new-project"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={64}
                  className="h-8 px-2 rounded-md bg-bg border border-line focus:border-accent outline-none"
                  placeholder="Support bot"
                />
                {error && <p className="text-error text-[12px]">{error}</p>}
                <button
                  type="submit"
                  disabled={pending}
                  className="h-8 rounded-md bg-accent text-on-accent font-medium disabled:opacity-60"
                >
                  {pending ? "Creating…" : "Create project"}
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="w-full text-left px-2 py-1.5 rounded-md hover:bg-raised text-muted"
              >
                + New project
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
