"use client";

import { useEffect, useState } from "react";

export type Theme = "system" | "light" | "dark";
const KEY = "as_theme";
const NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Theme, string> = {
  system: "System theme",
  light: "Light theme",
  dark: "Dark theme",
};

/** Applies a theme now and remembers it (the inline script in layout.tsx reapplies it on load). */
export function setTheme(t: Theme) {
  const root = document.documentElement;
  if (t === "system") {
    delete root.dataset.theme;
    localStorage.removeItem(KEY);
  } else {
    root.dataset.theme = t;
    localStorage.setItem(KEY, t);
  }
  window.dispatchEvent(new Event("as-theme"));
}

export function currentTheme(): Theme {
  const t = typeof document === "undefined" ? undefined : document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
}

/** Header button: System → Light → Dark. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  // "system" on the server and first render; synced after mount (no hydration mismatch).
  const [theme, setState] = useState<Theme>("system");
  useEffect(() => {
    const sync = () => setState(currentTheme());
    sync();
    window.addEventListener("as-theme", sync);
    return () => window.removeEventListener("as-theme", sync);
  }, []);
  return (
    <button
      type="button"
      onClick={() => setTheme(NEXT[theme])}
      title={`${LABEL[theme]} (click for ${LABEL[NEXT[theme]].toLowerCase()})`}
      aria-label={LABEL[theme]}
      className={`size-7 grid place-items-center rounded-md text-muted hover:text-fg hover:bg-raised ${className}`}
    >
      <svg
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden
      >
        {theme === "light" ? (
          <>
            <circle cx="8" cy="8" r="3" />
            <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
          </>
        ) : theme === "dark" ? (
          <path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7Z" />
        ) : (
          <>
            <circle cx="8" cy="8" r="5.5" />
            <path d="M8 2.5v11A5.5 5.5 0 0 0 8 2.5Z" fill="currentColor" />
          </>
        )}
      </svg>
    </button>
  );
}
