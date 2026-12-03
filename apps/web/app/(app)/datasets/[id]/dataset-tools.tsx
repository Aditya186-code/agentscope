"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import {
  deleteDatasetAction,
  deleteDatasetItemAction,
  getDatasetItemAction,
  importJsonlAction,
} from "../../actions";
import { secondaryBtn } from "../../dialog";

const ItemDialog = dynamic(() => import("../item-dialog").then((m) => m.ItemDialog), {
  ssr: false,
});

/** Header buttons: Add item, Import JSONL, Export, Delete. */
export function DatasetTools({ datasetId, name }: { datasetId: string; name: string }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [pending, start] = useTransition();

  const onFile = (f: File | undefined) => {
    if (!f) return;
    start(async () => {
      const res = await importJsonlAction(datasetId, await f.text());
      if (file.current) file.current.value = "";
      if (!res.ok) return setNote({ text: res.error, error: true });
      const skipped = res.errors.length ? ` · skipped: ${res.errors.slice(0, 3).join("; ")}` : "";
      setNote({ text: `Imported ${res.added} item${res.added === 1 ? "" : "s"}${skipped}` });
    });
  };

  return (
    <div className="flex items-center gap-2">
      {note && (
        <span role="status" className={`text-[12px] ${note.error ? "text-error" : "text-muted"}`}>
          {note.text}
        </span>
      )}
      <button type="button" className={secondaryBtn} onClick={() => setAdding(true)}>
        + Add item
      </button>
      <label className={`${secondaryBtn} inline-flex items-center cursor-pointer`}>
        {pending ? "Importing…" : "Import JSONL"}
        <input
          ref={file}
          type="file"
          accept=".jsonl,.ndjson,.json,.txt"
          className="sr-only"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </label>
      <a
        href={`/api/datasets/${datasetId}/export`}
        className={`${secondaryBtn} inline-flex items-center`}
      >
        Export
      </a>
      {confirming ? (
        <span className="flex items-center gap-1">
          <button
            type="button"
            className="h-8 px-3 rounded-md bg-error text-on-accent font-medium"
            onClick={() =>
              start(async () => {
                await deleteDatasetAction(datasetId);
                router.push("/datasets");
              })
            }
          >
            Delete “{name}”
          </button>
          <button
            type="button"
            className="h-8 px-2 text-muted"
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="h-8 px-2 text-muted hover:text-error"
          onClick={() => setConfirming(true)}
        >
          Delete…
        </button>
      )}
      {adding && <ItemDialog datasetId={datasetId} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Per-row Edit / Delete. */
export function ItemActions({ datasetId, itemId }: { datasetId: string; itemId: string }) {
  const [editing, setEditing] = useState<{ id: string; input: unknown; expected: unknown } | null>(
    null,
  );
  const [pending, start] = useTransition();
  return (
    <span className="relative z-10 flex gap-2 justify-end text-[12px]">
      <button
        type="button"
        className="text-muted hover:text-accent"
        onClick={() =>
          start(async () => {
            const it = await getDatasetItemAction(itemId);
            if (it) setEditing(it);
          })
        }
      >
        Edit
      </button>
      <button
        type="button"
        disabled={pending}
        className="text-muted hover:text-error"
        onClick={() => start(async () => void (await deleteDatasetItemAction(datasetId, itemId)))}
      >
        Delete
      </button>
      {editing && (
        <ItemDialog datasetId={datasetId} item={editing} onClose={() => setEditing(null)} />
      )}
    </span>
  );
}
