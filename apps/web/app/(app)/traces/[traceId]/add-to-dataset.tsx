"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { responseText } from "@/lib/compare";
import { parseLoose, toEditable } from "@/lib/eval-format";
import { addSpanToDatasetAction, listDatasetsAction } from "../../actions";
import { Dialog, fieldCls, primaryBtn } from "../../dialog";

const NEW = "__new__";

/** "+ Dataset": save this span's input (and output as the expected answer) as a test case. */
export function AddToDatasetDialog({
  traceId,
  spanId,
  spanType,
  input,
  output,
  onClose,
}: {
  traceId: string;
  spanId: string;
  spanType: string;
  input: unknown;
  output: unknown;
  onClose: () => void;
}) {
  const [datasets, setDatasets] = useState<{ id: string; name: string; items: number }[] | null>(
    null,
  );
  const [target, setTarget] = useState<string>(NEW);
  const [newName, setNewName] = useState("");
  const [inText, setInText] = useState(toEditable(input));
  const [expText, setExpText] = useState(
    toEditable(spanType === "llm" ? responseText(output) : output),
  );
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; name: string } | null>(null);
  const [pending, start] = useTransition();
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    listDatasetsAction().then((d) => {
      setDatasets(d);
      if (d[0]) setTarget(d[0].id);
      select.current?.focus();
    });
  }, []);

  const submit = () =>
    start(async () => {
      if (done) return onClose();
      setError(null);
      const res = await addSpanToDatasetAction({
        traceId,
        spanId,
        ...(target === NEW ? { newDatasetName: newName } : { datasetId: target }),
        input: parseLoose(inText),
        expected: parseLoose(expText),
      });
      if (!res.ok) return setError(res.error);
      setDone({ id: res.datasetId, name: res.datasetName });
    });

  return (
    <Dialog
      title="Add to dataset"
      subtitle="Saves this step as a test case. Edit the expected output to what the agent should have said."
      onClose={onClose}
      onSubmit={submit}
      footer={
        done ? (
          <>
            <span role="status" className="text-ok text-[13px]">
              Added to{" "}
              <Link href={`/datasets/${done.id}`} className="underline">
                {done.name}
              </Link>
            </span>
            <button type="submit" className={`${primaryBtn} ml-auto`}>
              Done
            </button>
          </>
        ) : (
          <>
            {error && (
              <p role="alert" className="text-error text-[12px]">
                {error}
              </p>
            )}
            <button type="button" onClick={onClose} className="ml-auto h-8 px-3 text-muted">
              Cancel
            </button>
            <button type="submit" disabled={pending || datasets === null} className={primaryBtn}>
              {pending ? "Adding…" : "Add"}
            </button>
          </>
        )
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1" htmlFor="ds-target">
          <span className="text-[12px] text-muted">Dataset</span>
          <select
            id="ds-target"
            ref={select}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className={`${fieldCls} h-8`}
          >
            {(datasets ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.items})
              </option>
            ))}
            <option value={NEW}>+ New dataset…</option>
          </select>
        </label>
        {target === NEW && (
          <label className="flex flex-col gap-1" htmlFor="ds-new-name">
            <span className="text-[12px] text-muted">New dataset name</span>
            <input
              id="ds-new-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. refund-failures"
              className={`${fieldCls} h-8`}
            />
          </label>
        )}
      </div>
      <label className="flex flex-col gap-1" htmlFor="ds-input">
        <span className="text-[12px] text-muted">Input</span>
        <textarea
          id="ds-input"
          value={inText}
          onChange={(e) => setInText(e.target.value)}
          rows={7}
          className={`${fieldCls} py-2 font-mono text-[12px] resize-y`}
        />
      </label>
      <label className="flex flex-col gap-1" htmlFor="ds-expected">
        <span className="text-[12px] text-muted">Expected output</span>
        <textarea
          id="ds-expected"
          value={expText}
          onChange={(e) => setExpText(e.target.value)}
          rows={5}
          className={`${fieldCls} py-2 font-mono text-[12px] resize-y`}
        />
      </label>
    </Dialog>
  );
}
