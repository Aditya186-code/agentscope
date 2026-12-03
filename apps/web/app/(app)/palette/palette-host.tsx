"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { PaletteProject } from "./palette";

// The palette's code loads only the first time it's opened.
const Palette = dynamic(() => import("./palette").then((m) => m.Palette), { ssr: false });

export const OPEN_PALETTE_EVENT = "agentscope:open-palette";

export function PaletteHost({
  projects,
  currentProjectId,
}: {
  projects: PaletteProject[];
  currentProjectId: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, []);

  return open ? (
    <Palette
      projects={projects}
      currentProjectId={currentProjectId}
      onClose={() => setOpen(false)}
    />
  ) : null;
}

export function PaletteButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))}
      className="hidden md:flex shrink-0 items-center gap-2 h-7 px-2 rounded-md border border-line text-faint hover:text-fg hover:border-faint whitespace-nowrap"
      aria-label="Open command palette"
    >
      <span className="text-[12px] hidden xl:inline">Search or jump to…</span>
      <kbd>⌘K</kbd>
    </button>
  );
}
