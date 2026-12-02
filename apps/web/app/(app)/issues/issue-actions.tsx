"use client";

import { useTransition } from "react";
import { setIssueStatusAction } from "../actions";

type Status = "open" | "resolved" | "ignored";

/** Resolve / Ignore / Reopen. `compact` = text links for table rows. */
export function IssueRowActions({
  id,
  status,
  compact = true,
}: {
  id: string;
  status: Status;
  compact?: boolean;
}) {
  const [pending, start] = useTransition();
  const set = (s: Status) => start(async () => void (await setIssueStatusAction([id], s)));
  const cls = compact
    ? "text-[12px] text-muted hover:text-fg disabled:opacity-50"
    : "h-8 px-3 rounded-md border border-line bg-surface hover:bg-raised font-medium disabled:opacity-50";
  return (
    <span className="inline-flex gap-3">
      {status === "open" ? (
        <>
          <button type="button" disabled={pending} className={cls} onClick={() => set("resolved")}>
            Resolve
          </button>
          <button type="button" disabled={pending} className={cls} onClick={() => set("ignored")}>
            Ignore
          </button>
        </>
      ) : (
        <button type="button" disabled={pending} className={cls} onClick={() => set("open")}>
          Reopen
        </button>
      )}
    </span>
  );
}
