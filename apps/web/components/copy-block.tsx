"use client";

import { useState } from "react";

/** A pre block with a Copy button (tiny client island). */
export function CopyBlock({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre
        title={label}
        className="font-mono text-[12px] leading-relaxed bg-surface border border-line rounded-md px-3 py-2 pr-16 overflow-x-auto select-all"
      >
        {value}
      </pre>
      <button
        type="button"
        className="absolute top-1.5 right-1.5 px-2 py-1 rounded-md border border-line bg-surface hover:bg-raised text-[12px]"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard blocked: the text is selectable */
          }
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
