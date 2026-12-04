"use client";
/**
 * The only client code in the sidebar. The sidebar itself is server-rendered HTML; these
 * islands toggle data attributes on it and highlight the active link.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentProps, type ReactNode, useEffect } from "react";
import { OPEN_PALETTE_EVENT } from "./palette/palette-host";

const SIDEBAR = "app-sidebar";
const COOKIE = "as_sidebar";
const typing = (t: EventTarget | null) =>
  (t as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=true]");

function setCollapsed(collapsed: boolean) {
  const el = document.getElementById(SIDEBAR);
  if (!el) return;
  el.dataset.collapsed = String(collapsed);
  // biome-ignore lint/suspicious/noDocumentCookie: tiny UI preference, read on the server
  document.cookie = `${COOKIE}=${collapsed ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
}
const toggleCollapsed = () =>
  setCollapsed(document.getElementById(SIDEBAR)?.dataset.collapsed !== "true");
const setDrawer = (open: boolean) => {
  const el = document.getElementById(SIDEBAR);
  if (el) el.dataset.drawer = String(open);
};

/** Link that marks itself current (aria-current) for its route and its sub-routes. */
export function NavLink({
  href,
  also = [],
  ...props
}: ComponentProps<typeof Link> & { href: string; also?: string[] }) {
  const path = usePathname();
  const on = [href, ...also].some((h) => path === h || path.startsWith(`${h}/`));
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      onClick={() => setDrawer(false)}
      {...props}
    />
  );
}

/** Collapse/expand button, plus the `[` shortcut (Linear-style). */
export function CollapseButton({ children, ...props }: ComponentProps<"button">) {
  return (
    <button type="button" onClick={toggleCollapsed} {...props}>
      {children}
    </button>
  );
}

export function SidebarKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "[") toggleCollapsed();
      if (e.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

export function DrawerButton({
  open,
  children,
  ...props
}: ComponentProps<"button"> & { open: boolean }) {
  return (
    <button type="button" onClick={() => setDrawer(open)} {...props}>
      {children}
    </button>
  );
}

/** Dispatches a window event (open the palette or the shortcuts list). */
export function EventButton({
  event,
  children,
  ...props
}: ComponentProps<"button"> & { event: "palette" | "shortcuts"; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() =>
        window.dispatchEvent(
          new Event(event === "palette" ? OPEN_PALETTE_EVENT : "agentscope:open-shortcuts"),
        )
      }
      {...props}
    >
      {children}
    </button>
  );
}
