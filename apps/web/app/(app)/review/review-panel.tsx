"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { fillReviewQueueAction, skipReviewAction, submitReviewAction } from "../actions";
import { fieldCls, primaryBtn, secondaryBtn } from "../dialog";

const DATASET_KEY = "as_review_dataset";

/** Verdict controls for the current item: g = good, b = bad, s = skip (when not typing). */
export function ReviewActions({
  id,
  datasets,
}: {
  id: string;
  datasets: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const noteRef = useRef<HTMLTextAreaElement>(null);

  // Remember the chosen dataset between items (and visits).
  useEffect(() => {
    const saved = localStorage.getItem(DATASET_KEY) ?? "";
    if (datasets.some((d) => d.id === saved)) setDatasetId(saved);
  }, [datasets]);

  const act = (verdict: "good" | "bad" | "skip") =>
    start(async () => {
      setError(null);
      const res =
        verdict === "skip"
          ? await skipReviewAction(id)
          : await submitReviewAction({ id, verdict, note, datasetId: datasetId || undefined });
      if (!res.ok && "error" in res) return setError(String(res.error));
      setNote("");
      router.refresh();
    });

  // Latest act in a ref so the key listener is registered once.
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "g") actRef.current("good");
      else if (e.key === "b") actRef.current("bad");
      else if (e.key === "s") actRef.current("skip");
      else if (e.key === "n") {
        e.preventDefault();
        noteRef.current?.focus();
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const kbd = "ml-1.5 text-[11px] opacity-70 font-mono";
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1" htmlFor="review-note">
        <span className="text-[12px] text-muted">
          Note <span className="text-faint">(n). For a bad run, write the right answer here</span>
        </span>
        <textarea
          id="review-note"
          ref={noteRef}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
          }}
          rows={2}
          className={`${fieldCls} py-1.5 resize-y`}
          placeholder="What's wrong, or what the agent should have said"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => act("good")}
          className="h-8 px-3 rounded-md font-medium text-on-accent bg-ok disabled:opacity-60"
        >
          Good<span className={kbd}>g</span>
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => act("bad")}
          className="h-8 px-3 rounded-md font-medium text-on-accent bg-error disabled:opacity-60"
        >
          Bad<span className={kbd}>b</span>
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => act("skip")}
          className={secondaryBtn}
        >
          Skip<span className={kbd}>s</span>
        </button>
        <label
          className="ml-auto flex items-center gap-2 text-[12px] text-muted"
          htmlFor="review-dataset"
        >
          Also add to
          <select
            id="review-dataset"
            value={datasetId}
            onChange={(e) => {
              setDatasetId(e.target.value);
              localStorage.setItem(DATASET_KEY, e.target.value);
            }}
            className={`${fieldCls} h-8`}
          >
            <option value="">no dataset</option>
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="text-error text-[12px]">{error}</p>}
    </div>
  );
}

const SOURCES = {
  failed: "Failed runs (last 24 h)",
  low: "Low online scores (last 7 days)",
  thumbs_down: "Thumbs down from users (last 7 days)",
  sample: "Random sample (last 24 h)",
};

/** "Add runs to review" row. */
export function FillQueue() {
  const router = useRouter();
  const [source, setSource] = useState<keyof typeof SOURCES>("failed");
  const [n, setN] = useState("20");
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await fillReviewQueueAction(source, Number(n) || 20);
          if (!res.ok) return setNote({ text: res.error, error: true });
          setNote({
            text: res.added
              ? `Added ${res.added} run${res.added === 1 ? "" : "s"}.`
              : "No new runs found there.",
          });
          router.refresh();
        });
      }}
    >
      <label className="flex flex-col gap-1" htmlFor="review-source">
        <span className="text-[12px] text-muted">Add runs to review</span>
        <select
          id="review-source"
          value={source}
          onChange={(e) => setSource(e.target.value as keyof typeof SOURCES)}
          className={`${fieldCls} h-8`}
        >
          {Object.entries(SOURCES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1" htmlFor="review-n">
        <span className="text-[12px] text-muted">Up to</span>
        <input
          id="review-n"
          inputMode="numeric"
          value={n}
          onChange={(e) => setN(e.target.value.replace(/\D/g, "").slice(0, 3))}
          className={`${fieldCls} h-8 w-16 font-mono`}
        />
      </label>
      <button type="submit" disabled={pending} className={`${primaryBtn}`}>
        {pending ? "Adding…" : "Add"}
      </button>
      {note && (
        <span className={`text-[12px] self-center ${note.error ? "text-error" : "text-muted"}`}>
          {note.text}
        </span>
      )}
    </form>
  );
}
