"use client";

import { useState, useTransition } from "react";
import {
  createScoreRuleAction,
  deleteScoreRuleAction,
  setScoreRuleEnabledAction,
} from "../actions";
import { fieldCls, primaryBtn } from "../dialog";

export interface RuleView {
  id: string;
  name: string;
  agent: string | null;
  samplePercent: number;
  monthlyBudgetUsd: number;
  spendUsd: number;
  scored: number;
  avgScore: number | null;
  failing: number;
  enabled: boolean;
  escalate: boolean;
  rubric: string;
}

const num = (v: string) => v.replace(/[^\d.]/g, "");
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function ScoreRulesPanel({
  rules,
  agents,
  hasKey,
}: {
  rules: RuleView[];
  agents: string[];
  hasKey: boolean;
}) {
  const [name, setName] = useState("");
  const [agent, setAgent] = useState("");
  const [sample, setSample] = useState("10");
  const [budget, setBudget] = useState("10");
  const [rubric, setRubric] = useState("");
  const [escalate, setEscalate] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-3">
      {!hasKey && (
        <p className="text-[12px] text-warn">
          Add an Anthropic key above first: judges run with it. Without one, only failed and empty
          runs are scored (free checks).
        </p>
      )}
      {rules.length > 0 && (
        <ul className="border border-line rounded-lg divide-y divide-line">
          {rules.map((r) => (
            <li key={r.id} className="px-3 py-2.5 flex flex-col gap-1">
              <div className="flex items-center gap-3 text-[13px]">
                <span className={`font-medium ${r.enabled ? "" : "text-faint"}`}>{r.name}</span>
                <span className="text-muted text-[12px]">
                  {r.agent ?? "all agents"} · {r.samplePercent}% sampled
                  {r.escalate ? " · escalates" : ""}
                </span>
                <span className="ml-auto flex gap-3 text-[12px]">
                  <button
                    type="button"
                    disabled={pending}
                    className="text-muted hover:text-fg"
                    onClick={() => start(() => setScoreRuleEnabledAction(r.id, !r.enabled))}
                  >
                    {r.enabled ? "Pause" : "Resume"}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    className="text-muted hover:text-error"
                    onClick={() => start(() => deleteScoreRuleAction(r.id))}
                  >
                    Delete
                  </button>
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 text-[12px] text-muted tabular">
                <span>
                  7 days: {r.scored} scored
                  {r.avgScore != null && (
                    <>
                      {" "}
                      · avg{" "}
                      <span className={r.avgScore < 0.5 ? "text-error" : "text-fg"}>
                        {pct(r.avgScore)}
                      </span>
                    </>
                  )}
                  {r.failing > 0 && <span className="text-error"> · {r.failing} below 50%</span>}
                </span>
                <span className={r.spendUsd >= r.monthlyBudgetUsd ? "text-warn" : ""}>
                  ${r.spendUsd.toFixed(2)} of ${r.monthlyBudgetUsd} this month
                  {r.spendUsd >= r.monthlyBudgetUsd
                    ? " (budget reached, paused until the 1st)"
                    : ""}
                </span>
              </div>
              <p className="text-[12px] text-faint truncate" title={r.rubric}>
                {r.rubric}
              </p>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const res = await createScoreRuleAction({
              name,
              agent: agent || null,
              samplePercent: Number(sample),
              monthlyBudgetUsd: Number(budget),
              rubric,
              escalate,
            });
            if (!res.ok) return setError(res.error);
            setName("");
            setRubric("");
          });
        }}
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 flex-1 min-w-[160px]" htmlFor="sr-name">
            <span className="text-[12px] text-muted">Name</span>
            <input
              id="sr-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Answers the question"
              className={`${fieldCls} h-8`}
            />
          </label>
          <label className="flex flex-col gap-1" htmlFor="sr-agent">
            <span className="text-[12px] text-muted">Agent</span>
            <select
              id="sr-agent"
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
              className={`${fieldCls} h-8 max-w-[200px]`}
            >
              <option value="">All agents</option>
              {agents.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1" htmlFor="sr-sample">
            <span className="text-[12px] text-muted">Sample %</span>
            <input
              id="sr-sample"
              inputMode="decimal"
              required
              value={sample}
              onChange={(e) => setSample(num(e.target.value))}
              className={`${fieldCls} h-8 w-20 font-mono`}
            />
          </label>
          <label className="flex flex-col gap-1" htmlFor="sr-budget">
            <span className="text-[12px] text-muted">Budget $/month</span>
            <input
              id="sr-budget"
              inputMode="decimal"
              required
              value={budget}
              onChange={(e) => setBudget(num(e.target.value))}
              className={`${fieldCls} h-8 w-24 font-mono`}
            />
          </label>
        </div>
        <label className="flex flex-col gap-1" htmlFor="sr-rubric">
          <span className="text-[12px] text-muted">Rubric (what a good answer does)</span>
          <textarea
            id="sr-rubric"
            required
            rows={2}
            value={rubric}
            onChange={(e) => setRubric(e.target.value)}
            placeholder="Answers the customer's actual question, cites the order status, and is polite."
            className={`${fieldCls} py-1.5`}
          />
        </label>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-[12px] text-muted" htmlFor="sr-escalate">
            <input
              id="sr-escalate"
              type="checkbox"
              checked={escalate}
              onChange={(e) => setEscalate(e.target.checked)}
            />
            Ask Opus when Haiku is unsure (3/5)
          </label>
          <button type="submit" disabled={pending} className={`${primaryBtn} h-8 ml-auto`}>
            Add rule
          </button>
        </div>
      </form>
      {error && <p className="text-error text-[12px]">{error}</p>}
    </div>
  );
}
