"use client";

import type { ReactNode } from "react";

/** Modal shell: backdrop, Esc / backdrop click to close, ⌘↵ to submit. */
export function Dialog({
  title,
  subtitle,
  onClose,
  onSubmit,
  footer,
  children,
  width = 640,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  onSubmit: () => void;
  footer: ReactNode;
  children: ReactNode;
  width?: number;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[8vh] px-4">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-black/30 cursor-default"
        onClick={onClose}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ maxWidth: width }}
        className="relative w-full bg-surface border border-line rounded-xl shadow-2xl flex flex-col max-h-[84vh]"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit();
          }
        }}
      >
        <div className="px-4 py-3 border-b border-line">
          <h2 className="font-semibold text-[14px]">{title}</h2>
          {subtitle && <p className="text-muted text-[12px] mt-0.5">{subtitle}</p>}
        </div>
        <div className="p-4 flex flex-col gap-3 overflow-auto">{children}</div>
        <div className="flex items-center gap-2 px-4 py-3 border-t border-line">{footer}</div>
      </form>
    </div>
  );
}

export const fieldCls =
  "px-2.5 rounded-md bg-bg border border-line focus:border-accent outline-none text-[13px] placeholder:text-faint";
export const primaryBtn =
  "h-8 px-3 rounded-md bg-accent text-on-accent font-medium disabled:opacity-60";
export const secondaryBtn =
  "h-8 px-3 rounded-md border border-line hover:border-accent hover:text-accent font-medium text-[13px]";
