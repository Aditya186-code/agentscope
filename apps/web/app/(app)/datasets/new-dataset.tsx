"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createDatasetAction } from "../actions";
import { fieldCls, primaryBtn } from "../dialog";

export function NewDataset() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await createDatasetAction(name);
          if (!res.ok) return setError(res.error);
          setName("");
          setError(null);
          router.push(`/datasets/${res.id}`);
        });
      }}
    >
      {error && (
        <span role="alert" className="text-error text-[12px]">
          {error}
        </span>
      )}
      <input
        id="new-dataset"
        aria-label="New dataset name"
        placeholder="New dataset name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={`${fieldCls} h-8 w-56`}
      />
      <button type="submit" disabled={pending || !name.trim()} className={primaryBtn}>
        Create
      </button>
    </form>
  );
}
