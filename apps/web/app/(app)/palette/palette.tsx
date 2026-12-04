"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { setTheme } from "../../theme-toggle";
import { setEnvAction, switchProjectAction } from "../actions";
import { type Command, rankCommands } from "./commands";

export interface PaletteProject {
  projectId: string;
  projectName: string;
  orgName: string;
}

export function Palette({
  projects,
  currentProjectId,
  onClose,
}: {
  projects: PaletteProject[];
  currentProjectId: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => input.current?.focus(), []);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    return [
      {
        id: "go-home",
        group: "Go to",
        title: "Home",
        keywords: "overview dashboard charts stats what's broken",
        run: go("/overview"),
      },
      {
        id: "go-traces",
        group: "Go to",
        title: "Traces",
        keywords: "runs list",
        run: go("/traces"),
      },
      {
        id: "go-sessions",
        group: "Go to",
        title: "Sessions",
        keywords: "conversations chats users multi-turn",
        run: go("/sessions"),
      },
      {
        id: "go-issues",
        group: "Go to",
        title: "Issues",
        keywords: "problems loops failures errors detected",
        run: go("/issues"),
      },
      {
        id: "go-tools",
        group: "Go to",
        title: "Tools & skills",
        keywords: "skills sub-agents subagents mcp servers tools failing components",
        run: go("/tools"),
      },
      {
        id: "go-claude-code",
        group: "Go to",
        title: "Claude Code",
        keywords: "team developers repos spend usage agent sdk permission",
        run: go("/claude-code"),
      },
      {
        id: "go-review",
        group: "Go to",
        title: "Review queue",
        keywords: "annotate label human feedback good bad queue",
        run: go("/review"),
      },
      {
        id: "go-replays",
        group: "Go to",
        title: "Replays",
        keywords: "replay batch many runs prompt change regression test compare",
        run: go("/replays"),
      },
      {
        id: "go-prompts",
        group: "Go to",
        title: "Prompts",
        keywords: "prompt versions system prompt compare regressions",
        run: go("/prompts"),
      },
      {
        id: "go-datasets",
        group: "Go to",
        title: "Datasets",
        keywords: "test cases evals jsonl",
        run: go("/datasets"),
      },
      {
        id: "go-experiments",
        group: "Go to",
        title: "Experiments",
        keywords: "evals scores compare runs",
        run: go("/experiments"),
      },
      {
        id: "go-docs",
        group: "Go to",
        title: "Docs",
        keywords: "documentation guide help sdk",
        run: go("/docs"),
      },
      {
        id: "go-settings",
        group: "Go to",
        title: "Settings",
        keywords: "api keys project model provider alerts privacy",
        run: go("/settings"),
      },
      ...(
        [
          ["provider", "Settings: Model provider", "anthropic key claude replay"],
          ["scoring", "Settings: Online scoring", "judge rubric llm"],
          ["alerts", "Settings: Alerts", "slack webhook digest notify"],
          ["privacy", "Settings: Privacy", "pii retention gdpr delete user"],
        ] as const
      ).map<Command>(([tab, title, keywords]) => ({
        id: `settings-${tab}`,
        group: "Go to",
        title,
        keywords,
        run: go(`/settings?tab=${tab}`),
      })),
      {
        id: "new-key",
        group: "Go to",
        title: "Create an API key",
        keywords: "settings token",
        run: go("/settings"),
      },
      {
        id: "f-errors",
        group: "Filters",
        title: "Show errors",
        keywords: "failed broken status",
        run: go("/traces?status=error"),
      },
      {
        id: "f-errors-1h",
        group: "Filters",
        title: "Errors in the last hour",
        keywords: "failed recent",
        run: go("/traces?status=error&range=1h"),
      },
      {
        id: "f-24h",
        group: "Filters",
        title: "Last 24 hours",
        keywords: "today recent time",
        run: go("/traces?range=24h"),
      },
      {
        id: "f-cost",
        group: "Filters",
        title: "Expensive traces (≥ $0.05)",
        keywords: "cost money",
        run: go("/traces?cost=0.05"),
      },
      {
        id: "f-slow",
        group: "Filters",
        title: "Slow traces (≥ 10 s)",
        keywords: "duration latency",
        run: go("/traces?dur=10"),
      },
      {
        id: "f-clear",
        group: "Filters",
        title: "Clear filters",
        keywords: "reset all",
        run: go("/traces"),
      },
      ...(
        [
          ["prod", "Show production runs", "hide evals environment"],
          ["eval", "Show eval runs only", "evals ci tests environment"],
          ["all", "Show all runs", "production evals environment"],
        ] as const
      ).map<Command>(([env, title, keywords]) => ({
        id: `env-${env}`,
        group: "Filters",
        title,
        keywords,
        run: async () => {
          const form = new FormData();
          form.set("env", env);
          await setEnvAction(form);
          router.refresh();
        },
      })),
      ...projects
        .filter((p) => p.projectId !== currentProjectId)
        .map<Command>((p) => ({
          id: `p-${p.projectId}`,
          group: "Projects",
          title: `Switch to ${p.projectName}`,
          keywords: p.orgName,
          hint: p.orgName,
          run: async () => {
            const res = await switchProjectAction(p.projectId);
            if (res.ok) {
              router.push("/traces");
              router.refresh();
            }
          },
        })),
      ...(["light", "dark", "system"] as const).map((t) => ({
        id: `theme-${t}`,
        group: "Account" as const,
        title: t === "system" ? "Theme: match system" : `Theme: ${t}`,
        keywords: "appearance dark mode light mode color scheme",
        run: () => setTheme(t),
      })),
      {
        id: "sign-out",
        group: "Account",
        title: "Sign out",
        keywords: "logout log out",
        run: async () => {
          await authClient.signOut();
          router.push("/login");
          router.refresh();
        },
      },
    ];
  }, [projects, currentProjectId, router]);

  const results = useMemo(() => {
    const ranked = rankCommands(commands, query);
    const q = query.trim();
    if (!q) return ranked;
    // Matching commands come first; free text can always search traces.
    const search: Command = {
      id: "search",
      group: "Search",
      title: `Search traces for "${q}"`,
      run: () => router.push(`/traces?q=${encodeURIComponent(q)}`),
    };
    return [...ranked, search];
  }, [commands, query, router]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const run = async (c: Command | undefined) => {
    if (!c) return;
    onClose();
    await c.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      e.preventDefault();
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      void run(results[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-black/30 cursor-default"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="relative w-full max-w-[560px] bg-surface border border-line rounded-xl shadow-2xl overflow-hidden"
        onKeyDown={onKeyDown}
      >
        <input
          ref={input}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          placeholder="Type a command or search traces…"
          aria-label="Command"
          aria-controls="palette-results"
          aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
          className="w-full h-12 px-4 bg-transparent outline-none text-[14px] border-b border-line placeholder:text-faint"
        />
        <div
          ref={list}
          id="palette-results"
          role="listbox"
          className="max-h-[340px] overflow-auto p-1.5"
        >
          {results.length === 0 && (
            <p className="px-3 py-6 text-center text-muted">No matching commands.</p>
          )}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {header && (
                  <p className="px-2.5 pt-2 pb-1 text-[11px] uppercase tracking-wider text-faint">
                    {header}
                  </p>
                )}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  tabIndex={-1}
                  onMouseMove={() => setActive(i)}
                  onClick={() => void run(c)}
                  onKeyDown={() => {}}
                  className={`flex items-center gap-2 px-2.5 h-9 rounded-md cursor-default ${
                    i === active ? "bg-accent-soft text-fg" : "text-muted"
                  }`}
                >
                  <span className="truncate">{c.title}</span>
                  {"hint" in c && c.hint && (
                    <span className="ml-auto text-[11px] text-faint truncate">{c.hint}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex gap-3 px-3 h-8 items-center border-t border-line text-[11px] text-faint">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
