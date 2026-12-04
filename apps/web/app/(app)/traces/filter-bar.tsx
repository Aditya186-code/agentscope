"use client";

import type { TraceFacets } from "@agentscope/db";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { activeFilterCount, type RANGES, tracesHref, type UrlFilters } from "@/lib/filters";
import { applyQuery, toQuery } from "@/lib/query";

// Not needed for first paint: loads right after, behind a same-size placeholder.
const SavedViews = dynamic(() => import("./saved-views").then((m) => m.SavedViews), {
  ssr: false,
  loading: () => (
    <span className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-line bg-surface text-[13px] text-muted">
      Views <span className="text-[10px]">▾</span>
    </span>
  ),
});

const RANGE_LABELS: Record<keyof typeof RANGES, string> = {
  "15m": "Last 15 min",
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};

const control =
  "h-8 px-2 rounded-md bg-surface border border-line text-[13px] outline-none focus:border-accent hover:border-faint";

export function FilterBar({
  filters,
  facets,
  projectId,
}: {
  filters: UrlFilters;
  facets: TraceFacets;
  projectId: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(() => toQuery(filters));
  const search = useRef<HTMLInputElement>(null);

  const go = (next: UrlFilters) => {
    const href = tracesHref(next);
    if (href !== tracesHref(filters)) start(() => router.replace(href, { scroll: false }));
  };
  const apply = (patch: Partial<UrlFilters>) => go({ ...filters, ...patch });

  // Typing applies after a pause. The ref always holds the latest filters.
  const latest = useRef({ filters, go });
  latest.current = { filters, go };
  useEffect(() => {
    const id = setTimeout(() => latest.current.go(applyQuery(latest.current.filters, q)), 250);
    return () => clearTimeout(id);
  }, [q]);

  // When filters change elsewhere (a dropdown, Clear, back button), rewrite the text,
  // unless it already says the same thing (don't reformat what someone is typing).
  const text = useRef(q);
  text.current = q;
  useEffect(() => {
    if (tracesHref(applyQuery(filters, text.current)) !== tracesHref(filters))
      setQ(toQuery(filters));
  }, [filters]);

  // "/" focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || (e.target as HTMLElement).closest("input,textarea,select")) return;
      e.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const count = activeFilterCount(filters);
  const add = (token: string) => {
    const next = q.trim() ? `${q.trim()} ${token}` : token;
    setQ(next);
    requestAnimationFrame(() => {
      const el = search.current;
      if (!el) return;
      // Put the cursor inside an empty quote pair, else at the end.
      const at = token.endsWith('""') ? next.length - 1 : next.length;
      el.setSelectionRange(at, at);
    });
  };

  return (
    <div
      className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-line"
      aria-busy={pending}
    >
      <div className="group relative flex-1 min-w-[340px] max-w-[620px]">
        <label htmlFor="trace-search" className="sr-only">
          Search and filter traces
        </label>
        <input
          id="trace-search"
          ref={search}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.blur();
            if (e.key === "Enter") go(applyQuery(filters, q));
          }}
          placeholder="Search, or filter: status:error model:… cost>0.05"
          spellCheck={false}
          autoComplete="off"
          className={`${control} w-full pr-7 font-mono text-[12.5px] placeholder:font-sans placeholder:text-faint`}
        />
        {count > 0 ? (
          <button
            type="button"
            onClick={() => {
              setQ("");
              start(() => router.replace("/traces", { scroll: false }));
            }}
            aria-label={`Clear ${count === 1 ? "filter" : `${count} filters`}`}
            title="Clear all filters"
            className="absolute right-1 top-1/2 -translate-y-1/2 size-6 grid place-items-center rounded text-faint hover:text-fg hover:bg-raised"
          >
            ×
          </button>
        ) : (
          <kbd className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none group-focus-within:hidden">
            /
          </kbd>
        )}
        <div className="hidden group-focus-within:flex absolute left-0 top-full mt-1 z-20 w-[min(560px,90vw)] flex-col gap-1.5 rounded-panel border border-line bg-surface p-2.5 shadow-lg text-xs">
          <span className="text-faint">
            Words search every step&apos;s input, output and error. Add filters:
          </span>
          <span className="flex flex-wrap gap-1">
            {HINTS.map(([token, label]) => (
              <button
                key={token}
                type="button"
                // Keep focus in the input so the hint stays open.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(token)}
                className="h-6 px-1.5 rounded border border-line font-mono text-muted hover:text-fg hover:border-line-strong"
                title={label}
              >
                {token}
              </button>
            ))}
          </span>
        </div>
      </div>

      <fieldset className="flex rounded-md border border-line overflow-hidden h-8">
        <legend className="sr-only">Status</legend>
        {([undefined, "ok", "error"] as const).map((s) => (
          <button
            key={s ?? "all"}
            type="button"
            onClick={() => apply({ status: s })}
            aria-pressed={filters.status === s}
            className={`px-2.5 text-[13px] ${
              filters.status === s
                ? "bg-accent-soft text-accent font-medium"
                : "bg-surface text-muted hover:text-fg"
            } ${s ? "border-l border-line" : ""}`}
          >
            {s === undefined ? "All" : s === "ok" ? "OK" : "Errors"}
          </button>
        ))}
      </fieldset>

      <Select
        id="f-range"
        label="Time"
        value={filters.range}
        onChange={(v) => apply({ range: v as UrlFilters["range"], from: undefined, to: undefined })}
      >
        <option value="">Any time</option>
        {Object.entries(RANGE_LABELS).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </Select>
      <FacetSelect
        id="f-name"
        label="Agent"
        all="All agents"
        values={facets.names}
        value={filters.name}
        onChange={(v) => apply({ name: v })}
      />
      <FacetSelect
        id="f-model"
        label="Model"
        all="All models"
        values={facets.models}
        value={filters.model}
        onChange={(v) => apply({ model: v })}
      />
      {facets.tags.length > 0 && (
        <FacetSelect
          id="f-tag"
          label="Tag"
          all="All tags"
          values={facets.tags}
          value={filters.tag}
          onChange={(v) => apply({ tag: v })}
        />
      )}

      <SavedViews projectId={projectId} href={tracesHref(filters)} active={count > 0} />

      {pending && <span className="text-faint text-[12px]">Loading…</span>}
    </div>
  );
}

const HINTS: [string, string][] = [
  ["status:error", "Only failed runs"],
  ["model:", "Runs that used a model"],
  ["agent:", "Runs of one agent"],
  ["user:", "One end user"],
  ["tag:", "Runs with a tag"],
  ["skill:", "Used a skill (also mcp:, tool:, subagent:)"],
  ["cost>0.05", "Cost at least $0.05"],
  ["dur>10", "Took at least 10 s"],
  ["last:1h", "15m, 1h, 24h, 7d, 30d"],
  ['output:""', "Search only outputs"],
  ['input:""', "Search only inputs"],
];

function Select({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || undefined)}
        className={`${control} ${value ? "border-accent text-accent" : ""} max-w-[160px]`}
      >
        {children}
      </select>
    </>
  );
}

function FacetSelect({
  values,
  all,
  value,
  ...rest
}: {
  id: string;
  label: string;
  all: string;
  values: string[];
  value: string | undefined;
  onChange: (v: string | undefined) => void;
}) {
  // Keep a value from the URL selectable even if it's not in the recent facets.
  const options = value && !values.includes(value) ? [value, ...values] : values;
  return (
    <Select value={value} {...rest}>
      <option value="">{all}</option>
      {options.map((v) => (
        <option key={v} value={v}>
          {v}
        </option>
      ))}
    </Select>
  );
}
