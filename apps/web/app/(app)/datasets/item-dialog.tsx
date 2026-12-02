"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { parseLoose, toEditable } from "@/lib/eval-format";
import { addDatasetItemAction, updateDatasetItemAction } from "../actions";
import { Dialog, fieldCls, primaryBtn } from "../dialog";

/** Add or edit one dataset item. Text that isn't JSON is stored as a string. */
export function ItemDialog({
  datasetId,
  item,
  onClose,
}: {
  datasetId: string;
  item?: { id: string; input: unknown; expected: unknown };
  onClose: () => void;
}) {
  const [input, setInput] = useState(toEditable(item?.input));
  const [expected, setExpected] = useState(toEditable(item?.expected));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => first.current?.focus(), []);

  const submit = () =>
    start(async () => {
      const value = { input: parseLoose(input), expected: parseLoose(expected) };
      const res = item
        ? await updateDatasetItemAction(datasetId, item.id, value)
        : await addDatasetItemAction(datasetId, value);
      if (!res.ok) return setError(res.error);
      onClose();
    });

  return (
    <Dialog
      title={item ? "Edit item" : "Add item"}
      subtitle="JSON or plain text. Expected output is optional (scorers like exact/contains compare against it)."
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          {error && (
            <p role="alert" className="text-error text-[12px]">
              {error}
            </p>
          )}
          <button type="button" onClick={onClose} className="ml-auto h-8 px-3 text-muted">
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryBtn}>
            {pending ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <label className="flex flex-col gap-1" htmlFor="item-input">
        <span className="text-[12px] text-muted">Input</span>
        <textarea
          id="item-input"
          ref={first}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={8}
          className={`${fieldCls} py-2 font-mono text-[12px] resize-y`}
        />
      </label>
      <label className="flex flex-col gap-1" htmlFor="item-expected">
        <span className="text-[12px] text-muted">Expected output</span>
        <textarea
          id="item-expected"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          rows={6}
          className={`${fieldCls} py-2 font-mono text-[12px] resize-y`}
        />
      </label>
    </Dialog>
  );
}
