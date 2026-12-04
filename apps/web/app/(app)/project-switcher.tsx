"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";
import type { P } from "./project-switcher-menu";

// The dropdown (project list + "new project" form) loads on first open.
const Menu = dynamic(() => import("./project-switcher-menu").then((m) => m.ProjectSwitcherMenu), {
  ssr: false,
});

export function ProjectSwitcher({ current, projects }: { current: P; projects: P[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Project: ${current.projectName}. Switch project`}
        className="w-full h-10 flex items-center gap-2.5 px-2 rounded-control border border-line hover:border-line-strong hover:bg-raised/60 transition-colors text-left"
      >
        <span
          className="size-6 rounded-[5px] bg-raised border border-line grid place-items-center text-2xs font-semibold text-muted shrink-0"
          aria-hidden
        >
          {current.projectName.trim().charAt(0).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-sm font-medium truncate">{current.projectName}</span>
          <span className="block text-2xs text-faint truncate">{current.orgName}</span>
        </span>
        <svg
          viewBox="0 0 24 24"
          className="size-3.5 text-faint shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />
        </svg>
      </button>
      {open && <Menu current={current} projects={projects} onClose={close} anchor={ref} />}
    </div>
  );
}
