/**
 * App sidebar: server-rendered (zero JS for the markup and icons). Collapse, the mobile
 * drawer and the active link are handled by the tiny islands in sidebar-islands.tsx, which
 * flip data attributes that the CSS below responds to.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import {
  IconDatasets,
  IconDocs,
  IconExperiments,
  IconHome,
  IconIssues,
  IconKeyboard,
  IconMenu,
  IconPrompts,
  IconReplay,
  IconReview,
  IconSearch,
  IconSessions,
  IconSettings,
  IconSidebar,
  IconTerminal,
  IconTools,
  IconTraces,
  IconX,
} from "@/components/icons";
import { ThemeToggle } from "../theme-toggle";
import { CollapseButton, DrawerButton, EventButton, NavLink, SidebarKeys } from "./sidebar-islands";

type Item = {
  href: string;
  label: string;
  icon: (p: { className?: string }) => ReactNode;
  also?: string[];
};

/** The workflow is the navigation: observe what happens, then improve it. */
const GROUPS: { label?: string; items: Item[] }[] = [
  { items: [{ href: "/overview", label: "Home", icon: IconHome }] },
  {
    label: "Observe",
    items: [
      { href: "/traces", label: "Traces", icon: IconTraces },
      { href: "/sessions", label: "Sessions", icon: IconSessions },
      { href: "/issues", label: "Issues", icon: IconIssues },
      { href: "/tools", label: "Tools & skills", icon: IconTools },
      { href: "/claude-code", label: "Claude Code", icon: IconTerminal },
    ],
  },
  {
    label: "Improve",
    items: [
      { href: "/review", label: "Review", icon: IconReview },
      { href: "/replays", label: "Replays", icon: IconReplay, also: ["/compare"] },
      { href: "/prompts", label: "Prompts", icon: IconPrompts },
      { href: "/datasets", label: "Datasets", icon: IconDatasets },
      { href: "/experiments", label: "Experiments", icon: IconExperiments },
    ],
  },
];

/* Collapsed rules apply on desktop only; the mobile drawer is always full width. */
const WIDE = "md:group-data-[collapsed=true]/sb:hidden";
const NARROW = "hidden md:group-data-[collapsed=true]/sb:grid";
const MINI_CENTER =
  "md:group-data-[collapsed=true]/sb:justify-center md:group-data-[collapsed=true]/sb:px-0";

function NavItem({ it, badge }: { it: Item; badge?: ReactNode }) {
  return (
    <NavLink
      href={it.href}
      also={it.also}
      title={it.label}
      className={`group/item h-8 flex items-center gap-2.5 px-2.5 rounded-control text-sm transition-colors text-muted hover:text-fg hover:bg-raised/70 aria-[current=page]:bg-raised aria-[current=page]:text-fg aria-[current=page]:font-medium ${MINI_CENTER}`}
    >
      <it.icon className="size-4 shrink-0 group-aria-[current=page]/item:text-accent" />
      <span className={`truncate ${WIDE}`}>{it.label}</span>
      {badge && <span className={`ml-auto ${WIDE}`}>{badge}</span>}
    </NavLink>
  );
}

const iconBtn =
  "size-7 grid place-items-center rounded-control text-faint hover:text-fg hover:bg-raised shrink-0";

export function Sidebar({
  collapsed,
  projectSwitcher,
  envSwitch,
  issuesBadge,
  userMenu,
}: {
  collapsed: boolean;
  projectSwitcher: ReactNode;
  envSwitch: ReactNode;
  issuesBadge?: ReactNode;
  userMenu: ReactNode;
}) {
  return (
    <>
      <SidebarKeys />
      {/* Mobile top bar */}
      <div className="md:hidden h-12 shrink-0 border-b border-line bg-surface flex items-center gap-2 px-3">
        <DrawerButton open aria-label="Open menu" className={`${iconBtn} size-8 text-muted`}>
          <IconMenu />
        </DrawerButton>
        <Link href="/overview" className="font-semibold tracking-tight">
          AgentScope
        </Link>
        <EventButton
          event="palette"
          aria-label="Search"
          className={`ml-auto ${iconBtn} size-8 text-muted`}
        >
          <IconSearch />
        </EventButton>
      </div>

      <aside
        id="app-sidebar"
        data-collapsed={collapsed}
        data-drawer="false"
        className={[
          "group/sb peer shrink-0 bg-surface border-r border-line flex flex-col",
          // desktop: static column that collapses to icons
          "md:w-[232px] md:data-[collapsed=true]:w-14 md:transition-[width] md:duration-150",
          // mobile: off-canvas drawer
          "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-[264px] max-md:shadow-pop",
          "max-md:-translate-x-full max-md:data-[drawer=true]:translate-x-0 max-md:transition-transform max-md:duration-150",
        ].join(" ")}
      >
        <div className={`h-12 flex items-center gap-2 px-3 ${MINI_CENTER}`}>
          <Link
            href="/overview"
            className="flex items-center gap-2 font-semibold tracking-tight min-w-0"
          >
            <span
              className="size-5 rounded-[5px] bg-accent grid place-items-center shrink-0"
              aria-hidden
            >
              <span className="size-2 rounded-full bg-on-accent" />
            </span>
            <span className={WIDE}>AgentScope</span>
          </Link>
          <CollapseButton
            aria-label="Collapse sidebar"
            title="Collapse sidebar  ["
            className={`ml-auto max-md:hidden ${iconBtn} ${WIDE}`}
          >
            <IconSidebar />
          </CollapseButton>
          <DrawerButton
            open={false}
            aria-label="Close menu"
            className={`ml-auto md:hidden ${iconBtn}`}
          >
            <IconX />
          </DrawerButton>
        </div>

        <div className={`px-3 flex flex-col gap-2 ${WIDE}`}>
          {projectSwitcher}
          {envSwitch}
        </div>

        <div className="mt-2 px-3 md:group-data-[collapsed=true]/sb:px-2">
          <EventButton
            event="palette"
            aria-label="Open command palette"
            title="Search  ⌘K"
            className={`h-8 w-full flex items-center gap-2 px-2.5 rounded-control border border-line bg-sunken text-faint hover:text-fg hover:border-line-strong transition-colors ${MINI_CENTER}`}
          >
            <IconSearch />
            <span className={`text-xs ${WIDE}`}>Search or jump to…</span>
            <kbd className={`ml-auto ${WIDE}`}>⌘K</kbd>
          </EventButton>
        </div>

        <nav
          aria-label="Main"
          className="mt-3 flex-1 overflow-y-auto px-3 md:group-data-[collapsed=true]/sb:px-2"
        >
          {GROUPS.map((g, i) => (
            <div key={g.label ?? i} className={i ? "mt-4" : ""}>
              {g.label && (
                <>
                  <div
                    className={`px-2.5 mb-1 text-2xs font-medium uppercase tracking-wider text-faint ${WIDE}`}
                  >
                    {g.label}
                  </div>
                  <div className={`mx-auto mb-1 w-4 border-t border-line ${NARROW}`} aria-hidden />
                </>
              )}
              <div className="flex flex-col gap-0.5">
                {g.items.map((it) => (
                  <NavItem
                    key={it.href}
                    it={it}
                    badge={it.href === "/issues" ? issuesBadge : undefined}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="py-3 px-3 md:group-data-[collapsed=true]/sb:px-2 border-t border-line flex flex-col gap-0.5">
          <NavItem it={{ href: "/docs", label: "Docs", icon: IconDocs }} />
          <NavItem it={{ href: "/settings", label: "Settings", icon: IconSettings }} />
          <div className="mt-2 flex items-center gap-1 md:group-data-[collapsed=true]/sb:flex-col">
            <div className={`min-w-0 flex-1 ${WIDE}`}>{userMenu}</div>
            <EventButton
              event="shortcuts"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts  ?"
              className={iconBtn}
            >
              <IconKeyboard />
            </EventButton>
            <ThemeToggle />
            <CollapseButton
              aria-label="Expand sidebar"
              title="Expand sidebar  ["
              className={`${iconBtn} ${NARROW}`}
            >
              <IconSidebar />
            </CollapseButton>
          </div>
        </div>
      </aside>
      {/* Mobile drawer backdrop (shown while the drawer is open) */}
      <DrawerButton
        open={false}
        aria-label="Close menu"
        tabIndex={-1}
        className="hidden max-md:peer-data-[drawer=true]:block fixed inset-0 z-30 bg-black/40"
      >
        {null}
      </DrawerButton>
    </>
  );
}
