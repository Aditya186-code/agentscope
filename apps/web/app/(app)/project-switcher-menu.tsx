"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { createProjectAction, switchProjectAction } from "./actions";

export interface P {
  projectId: string;
  projectName: string;
  orgName: string;
}

/** The switcher's dropdown; loaded on first open (see project-switcher.tsx). */
export function ProjectSwitcherMenu({
  current,
  projects,
  onClose,
  anchor,
}: {
  current: P;
  projects: P[];
  onClose: () => void;
  anchor: React.RefObject<HTMLDivElement | null>;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !anchor.current?.contains(e.target as Node)
      )
        onClose();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [anchor, onClose]);

  const go = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        setError(res.error ?? "That didn't work. Try again.");
        return;
      }
      onClose();
      router.push("/traces");
      router.refresh();
    });

  return (
    <>
      <div
        role="menu"
        className="absolute left-0 right-0 top-11 z-30 min-w-[220px] bg-surface border border-line rounded-panel shadow-pop p-1"
      >
        <p className="px-2 pt-1.5 pb-1 text-[11px] uppercase tracking-wider text-faint">Projects</p>
        {projects.map((p) => (
          <button
            key={p.projectId}
            type="button"
            role="menuitem"
            disabled={pending}
            onClick={() =>
              p.projectId === current.projectId
                ? onClose()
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
    </>
  );
}
