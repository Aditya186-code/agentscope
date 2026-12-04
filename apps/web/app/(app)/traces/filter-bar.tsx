"use client";

import type { TraceFacets } from "@agentscope/db";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { activeFilterCount, type RANGES, tracesHref, type UrlFilters } from "@/lib/filters";

const RANGE_LABELS: Record<keyof typeof RANGES, string> = {
  "15m": "Last 15 min",
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};

const control =
  "h-8 px-2 rounded-md bg-surface border border-line text-[13px] outline-none focus:border-accent hover:border-faint";

export function FilterBar({ filters, facets }: { filters: UrlFilters; facets: TraceFacets }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(filters.q ?? "");
  const search = useRef<HTMLInputElement>(null);

  const apply = (patch: Partial<UrlFilters>) =>
    start(() => router.replace(tracesHref({ ...filters, ...patch }), { scroll: false }));

  // Debounce typing in the search box. The ref always holds the latest filters.
  const latest = useRef({ filters, apply });
  latest.current = { filters, apply };
  useEffect(() => {
    if ((latest.current.filters.q ?? "") === q) return;
    const id = setTimeout(() => latest.current.apply({ q: q || undefined }), 250);
    return () => clearTimeout(id);
  }, [q]);

  // Keep the box in sync when filters change elsewhere (Clear, back button).
  useEffect(() => setQ(filters.q ?? ""), [filters.q]);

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

  return (
    <div
      className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-line"
      aria-busy={pending}
    >
      <div className="relative">
        <label htmlFor="trace-search" className="sr-only">
          Search traces
        </label>
        <input
          id="trace-search"
          ref={search}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
          placeholder="Search inputs, outputs, errors"
          title={
            'Matches the run name and any step\'s input, output or error. Narrow with input: or output: (e.g. output:"not found").'
          }
          className={`${control} w-[220px] pr-7 placeholder:text-faint`}
        />
        <kbd className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none">/</kbd>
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

      <NumberFilter
        id="f-cost"
        prefix="Cost ≥ $"
        value={filters.cost}
        step="0.01"
        onCommit={(v) => apply({ cost: v })}
      />
      <NumberFilter
        id="f-dur"
        prefix="Time ≥"
        suffix="s"
        value={filters.dur}
        step="0.5"
        onCommit={(v) => apply({ dur: v })}
      />
      <TextFilter
        id="f-user"
        prefix="User"
        value={filters.user}
        onCommit={(v) => apply({ user: v })}
      />

      {count > 0 && (
        <button
          type="button"
          onClick={() => {
            setQ("");
            start(() => router.replace("/traces", { scroll: false }));
          }}
          className="h-8 px-2 text-accent hover:underline"
        >
          Clear {count === 1 ? "filter" : `${count} filters`}
        </button>
      )}
      {pending && <span className="text-faint text-[12px]">Loading…</span>}
    </div>
  );
}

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
        className={`${control} ${value ? "border-accent text-accent" : ""} max-w-[200px]`}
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

/** Applies on Enter or blur, so typing "0.05" doesn't fire three requests. */
function useCommitted(value: string | undefined, onCommit: (v: string | undefined) => void) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const commit = () => {
    const v = draft.trim() || undefined;
    if (v !== value) onCommit(v);
  };
  return {
    value: draft,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value),
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") commit();
      if (e.key === "Escape") e.currentTarget.blur();
    },
  };
}

function NumberFilter({
  id,
  prefix,
  suffix,
  value,
  step,
  onCommit,
}: {
  id: string;
  prefix: string;
  suffix?: string;
  value: string | undefined;
  step: string;
  onCommit: (v: string | undefined) => void;
}) {
  const props = useCommitted(value, onCommit);
  return (
    <label
      htmlFor={id}
      className={`${control} flex items-center gap-1 text-muted ${value ? "border-accent text-accent" : ""}`}
    >
      <span className="whitespace-nowrap">{prefix}</span>
      <input
        id={id}
        type="number"
        min="0"
        step={step}
        inputMode="decimal"
        className="w-14 bg-transparent outline-none text-fg tabular"
        {...props}
      />
      {suffix && <span>{suffix}</span>}
    </label>
  );
}

function TextFilter({
  id,
  prefix,
  value,
  onCommit,
}: {
  id: string;
  prefix: string;
  value: string | undefined;
  onCommit: (v: string | undefined) => void;
}) {
  const props = useCommitted(value, onCommit);
  return (
    <label
      htmlFor={id}
      className={`${control} flex items-center gap-1 text-muted ${value ? "border-accent text-accent" : ""}`}
    >
      <span>{prefix}</span>
      <input
        id={id}
        className="w-24 bg-transparent outline-none text-fg"
        placeholder="any"
        {...props}
      />
    </label>
  );
}
