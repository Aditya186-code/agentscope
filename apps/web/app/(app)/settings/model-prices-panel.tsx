"use client";

import { useState, useTransition } from "react";
import { deleteModelPriceAction, setModelPriceAction } from "../actions";
import { fieldCls, primaryBtn } from "../dialog";

interface Price {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
}

const num = (v: string) => v.replace(/[^\d.]/g, "");

export function ModelPricesPanel({ prices, unpriced }: { prices: Price[]; unpriced: string[] }) {
  const [model, setModel] = useState(unpriced[0] ?? "");
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [cacheRead, setCacheRead] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-3">
      {unpriced.length > 0 && (
        <p className="text-[12px] text-warn">
          No price yet for {unpriced.slice(0, 5).join(", ")}
          {unpriced.length > 5 ? ` and ${unpriced.length - 5} more` : ""}: their spans show no cost.
        </p>
      )}
      {prices.length > 0 && (
        <table className="w-full text-[13px] border border-line rounded-lg overflow-hidden">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider text-faint border-b border-line">
              <th className="font-medium px-3 py-2">Model</th>
              <th className="font-medium py-2 pr-3 text-right">Input</th>
              <th className="font-medium py-2 pr-3 text-right">Output</th>
              <th className="font-medium py-2 pr-3 text-right">Cache read</th>
              <th className="py-2 pr-3" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {prices.map((p) => (
              <tr key={p.model} className="border-t border-line">
                <td className="px-3 py-2 font-mono text-[12px]">{p.model}</td>
                <td className="py-2 pr-3 text-right font-mono tabular">${p.input}</td>
                <td className="py-2 pr-3 text-right font-mono tabular">${p.output}</td>
                <td className="py-2 pr-3 text-right font-mono tabular">${p.cacheRead}</td>
                <td className="py-2 pr-3 text-right">
                  <button
                    type="button"
                    disabled={pending}
                    className="text-[12px] text-muted hover:text-error"
                    onClick={() => start(async () => void (await deleteModelPriceAction(p.model)))}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const res = await setModelPriceAction({
              model,
              input: Number(input),
              output: Number(output),
              ...(cacheRead ? { cacheRead: Number(cacheRead) } : {}),
            });
            if (!res.ok) return setError(res.error);
            setModel("");
            setInput("");
            setOutput("");
            setCacheRead("");
          });
        }}
      >
        <label className="flex flex-col gap-1 flex-1 min-w-[180px]" htmlFor="price-model">
          <span className="text-[12px] text-muted">Model id</span>
          <input
            id="price-model"
            list="unpriced-models"
            required
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="gemini-3.1-pro"
            className={`${fieldCls} h-8 font-mono`}
          />
          <datalist id="unpriced-models">
            {unpriced.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </label>
        {(
          [
            ["price-input", "Input $/1M", input, setInput, true],
            ["price-output", "Output $/1M", output, setOutput, true],
            ["price-cache", "Cache read $/1M", cacheRead, setCacheRead, false],
          ] as const
        ).map(([id, label, value, set, required]) => (
          <label key={id} className="flex flex-col gap-1" htmlFor={id}>
            <span className="text-[12px] text-muted">{label}</span>
            <input
              id={id}
              inputMode="decimal"
              required={required}
              value={value}
              placeholder={required ? "" : "10% of input"}
              onChange={(e) => set(num(e.target.value))}
              className={`${fieldCls} h-8 w-28 font-mono`}
            />
          </label>
        ))}
        <button type="submit" disabled={pending} className={`${primaryBtn} h-8`}>
          Save price
        </button>
      </form>
      {error && <p className="text-error text-[12px]">{error}</p>}
    </div>
  );
}
