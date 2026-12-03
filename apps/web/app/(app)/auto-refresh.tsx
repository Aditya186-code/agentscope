"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Re-renders the server page every `ms` while the tab is visible, and right away when the
 * tab becomes visible again (no stale data after switching back).
 */
export function AutoRefresh({ ms }: { ms: number }) {
  const router = useRouter();
  useEffect(() => refreshWhileVisible(ms, () => router.refresh()), [ms, router]);
  return null;
}

/** Interval + on-return refresh, paused while hidden. Returns the cleanup. */
export function refreshWhileVisible(ms: number, refresh: () => void): () => void {
  const id = setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, ms);
  const onVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(id);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
