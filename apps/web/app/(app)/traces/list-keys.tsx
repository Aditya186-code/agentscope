"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** j/k (or arrows) to move through rows, Enter to open. Optional live refresh. */
export function ListKeys({ autoRefresh }: { autoRefresh: boolean }) {
  const router = useRouter();

  useEffect(() => {
    let active = -1;
    const rows = () => Array.from(document.querySelectorAll<HTMLElement>("[data-row]"));
    const select = (i: number) => {
      const list = rows();
      if (list.length === 0) return;
      active = Math.max(0, Math.min(list.length - 1, i));
      list.forEach((r, idx) => {
        r.dataset.active = String(idx === active);
      });
      list[active]?.scrollIntoView({ block: "nearest" });
    };
    const onKey = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target as HTMLElement).closest("input,textarea,select")
      )
        return;
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        select(active + 1);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        select(active - 1);
      } else if (e.key === "Enter" && active >= 0) {
        const href = rows()[active]?.dataset.href;
        if (href) router.push(href);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 5000);
    return () => clearInterval(id);
  }, [autoRefresh, router]);

  return null;
}
