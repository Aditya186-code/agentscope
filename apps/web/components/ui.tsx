/**
 * The UI kit. Server-safe (no hooks): plain functions returning class names or markup,
 * so pages stay server components and ship no extra JS. See docs/design/redesign.md.
 */
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ------------------------------------------------------------------ buttons */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

/** Class names for a button look; use on <button>, <Link> or <a>. */
export function buttonClass(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  extra = "",
) {
  return cx(
    "inline-flex items-center justify-center gap-1.5 rounded-control font-medium whitespace-nowrap select-none",
    "transition-colors duration-100 disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none",
    "aria-disabled:opacity-45 aria-disabled:pointer-events-none",
    size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-sm",
    variant === "primary" && "bg-accent text-on-accent hover:bg-accent-hover shadow-panel",
    variant === "secondary" &&
      "bg-surface text-fg border border-line-strong hover:bg-raised shadow-panel",
    variant === "ghost" && "text-muted hover:text-fg hover:bg-raised",
    variant === "danger" &&
      "bg-surface text-error border border-line-strong hover:bg-error-soft hover:border-error/40",
    extra,
  );
}

export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}

/* ------------------------------------------------------------------ badges */
export type Tone = "neutral" | "accent" | "error" | "warn" | "ok";
const TONE: Record<Tone, string> = {
  neutral: "bg-raised text-muted border-line",
  accent: "bg-accent-soft text-accent border-transparent",
  error: "bg-error-soft text-error border-transparent",
  warn: "bg-warn-soft text-warn border-transparent",
  ok: "bg-ok-soft text-ok border-transparent",
};

/** Small status/label pill. Color is never the only signal: pass readable text. */
export function Badge({
  tone = "neutral",
  children,
  className,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex items-center gap-1 h-5 px-1.5 rounded-[5px] border text-2xs font-medium whitespace-nowrap",
        TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Count pill next to a tab or nav label (not a tab itself). */
export function Count({ n, tone = "neutral" }: { n: number | string; tone?: Tone }) {
  return (
    <span
      className={cx(
        "inline-grid place-items-center min-w-5 h-[18px] px-1 rounded-full text-2xs font-medium tabular",
        tone === "error" ? "bg-error-soft text-error" : "bg-raised text-muted",
      )}
    >
      {n}
    </span>
  );
}

/* ------------------------------------------------------------------ layout */
/** Standard page top: title, optional description, actions on the right, tabs/filters below. */
export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="border-b border-line bg-surface">
      <div className="px-6 pt-5 pb-4 flex items-start gap-4 flex-wrap">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-muted mt-0.5 max-w-3xl">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
      </div>
      {children && <div className="px-6 pb-3 flex items-center gap-3 flex-wrap">{children}</div>}
    </div>
  );
}

/** Scrollable page body with the standard padding. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <div className={cx("px-6 py-5", className)}>{children}</div>
    </div>
  );
}

export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx("bg-surface border border-line rounded-panel shadow-panel", className)}>
      {(title || actions) && (
        <header className="h-10 px-4 flex items-center gap-2 border-b border-line">
          {title && <h2 className="text-sm font-semibold">{title}</h2>}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClassName ?? "p-4"}>{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ data */
/** A headline number with optional delta vs the previous period and a link to the rows. */
export function Stat({
  label,
  value,
  delta,
  hint,
  href,
  tone,
}: {
  label: ReactNode;
  value: ReactNode;
  /** e.g. { text: "+12%", good: false } — good=undefined renders neutral. */
  delta?: { text: string; good?: boolean } | null;
  hint?: ReactNode;
  href?: string;
  tone?: Tone;
}) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div
        className={cx(
          "mt-1 text-xl font-semibold tracking-tight tabular",
          tone === "error" && "text-error",
          tone === "warn" && "text-warn",
        )}
      >
        {value}
      </div>
      <div className="mt-1 h-4 flex items-center gap-2 text-xs">
        {delta && (
          <span
            className={cx(
              "font-medium tabular",
              delta.good === true && "text-ok",
              delta.good === false && "text-error",
              delta.good === undefined && "text-muted",
            )}
          >
            {delta.text}
          </span>
        )}
        {hint && <span className="text-faint truncate">{hint}</span>}
      </div>
    </>
  );
  const cls = "block bg-surface border border-line rounded-panel shadow-panel px-4 py-3 min-w-0";
  return href ? (
    <Link href={href} className={cx(cls, "hover:border-line-strong transition-colors")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** One way to show "no value". */
export const NONE = <span className="text-faint">—</span>;

/** Title, why it's empty, and the next action. Top-aligned, never centered in the viewport. */
export function EmptyState({
  title,
  children,
  action,
  icon,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="border border-dashed border-line-strong rounded-panel px-6 py-10 text-center">
      {icon && (
        <div className="mx-auto mb-3 size-9 grid place-items-center rounded-full bg-raised text-muted">
          {icon}
        </div>
      )}
      <h3 className="text-md font-semibold">{title}</h3>
      {children && <div className="mt-1 text-muted max-w-md mx-auto">{children}</div>}
      {action && <div className="mt-4 flex justify-center gap-2">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ tabs */
/** Segmented links (ranges, status filters). Counts render as pills, never as another tab. */
export function Segmented({
  items,
  label,
}: {
  label: string;
  items: { href: string; label: ReactNode; active: boolean; count?: number }[];
}) {
  return (
    <nav
      aria-label={label}
      className="inline-flex p-0.5 rounded-control bg-raised border border-line"
    >
      {items.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          aria-current={it.active ? "page" : undefined}
          className={cx(
            "h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[5px] text-xs font-medium transition-colors",
            it.active ? "bg-surface text-fg shadow-panel" : "text-muted hover:text-fg",
          )}
        >
          {it.label}
          {it.count !== undefined && <Count n={it.count} />}
        </Link>
      ))}
    </nav>
  );
}
