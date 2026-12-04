"use client";

import { useState } from "react";
import { IconCheck, IconCopy } from "@/components/icons";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="size-6 grid place-items-center rounded-control text-faint hover:text-fg hover:bg-raised"
    >
      {done ? <IconCheck className="size-3.5 text-ok" /> : <IconCopy className="size-3.5" />}
    </button>
  );
}
