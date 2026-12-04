"use client";

import { useState, useTransition } from "react";
import {
  createAlertRuleAction,
  deleteAlertRuleAction,
  testAlertRuleAction,
  toggleAlertRuleAction,
} from "../actions";
import { fieldCls, primaryBtn, secondaryBtn } from "../dialog";

export interface AlertRuleView {
  id: string;
  name: string;
  condition: string;
  channel: string;
  urlHint: string;
  enabled: boolean;
  state: "ok" | "firing";
  lastValue: string | null;
}

/** How each metric's threshold is typed in (and converted to the stored value). */
const METRICS = {
  error_rate: { label: "Error rate above", unit: "%", scale: 0.01, def: 10, window: true },
  p95_ms: { label: "p95 duration above", unit: "ms", scale: 1, def: 10_000, window: true },
  cost_usd: { label: "Cost above", unit: "$", scale: 1, def: 5, window: true },
  traces: { label: "Trace volume above", unit: "traces", scale: 1, def: 1000, window: true },
  cost_spike: {
    label: "Cost per trace above normal by",
    unit: "× the last 7 days",
    scale: 1,
    def: 3,
    window: true,
  },
  tool_failures: {
    label: "A tool, skill or MCP server fails more than",
    unit: "% of calls",
    scale: 0.01,
    def: 20,
    window: true,
  },
  score_drop: {
    label: "Eval score drops by more than",
    unit: "pts",
    scale: 0.01,
    def: 5,
    window: false,
  },
  new_issue: {
    label: "An agent issue is new or regressed",
    unit: "",
    scale: 1,
    def: 0,
    window: false,
  },
  daily_digest: {
    label: "Every day: send a digest",
    unit: "",
    scale: 1,
    def: 0,
    window: false,
  },
} as const;
/** Metrics with no threshold to type in. */
const NO_THRESHOLD = new Set<Metric>(["new_issue", "daily_digest"]);
type Metric = keyof typeof METRICS;

export function AlertsPanel({ rules }: { rules: AlertRuleView[] }) {
  const [adding, setAdding] = useState(rules.length === 0);
  const [metric, setMetric] = useState<Metric>("error_rate");
  const [threshold, setThreshold] = useState(String(METRICS.error_rate.def));
  const [windowMin, setWindowMin] = useState("15");
  const [channel, setChannel] = useState<"slack" | "webhook">("slack");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<{ id?: string; text: string; error?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const m = METRICS[metric];

  const save = () =>
    start(async () => {
      const res = await createAlertRuleAction({
        name:
          metric === "new_issue"
            ? "Agent issues"
            : metric === "daily_digest"
              ? "Daily digest"
              : m.label.replace(/ (above|by more than|above normal by)$/, ""),
        metric,
        threshold: Number(threshold) * m.scale,
        windowMinutes: Number(windowMin) || 15,
        channel,
        url,
      });
      if (!res.ok) return setNote({ text: res.error, error: true });
      setNote(null);
      setUrl("");
      setAdding(false);
    });

  return (
    <div className="flex flex-col gap-3">
      {rules.length > 0 && (
        <ul className="border border-line rounded-lg divide-y divide-line">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2">
              <span
                className={`size-2 rounded-full shrink-0 ${!r.enabled ? "bg-faint" : r.state === "firing" ? "bg-error" : "bg-ok"}`}
                title={!r.enabled ? "Paused" : r.state === "firing" ? "Firing" : "OK"}
              />
              <div className="flex flex-col min-w-0">
                <span className="font-medium">{r.condition}</span>
                <span className="text-[12px] text-muted truncate">
                  {r.channel === "slack" ? "Slack" : "Webhook"} · {r.urlHint}
                  {r.lastValue !== null && ` · now ${r.lastValue}`}
                  {note?.id === r.id && (
                    <span className={note.error ? "text-error" : "text-ok"}> · {note.text}</span>
                  )}
                </span>
              </div>
              <span className="ml-auto flex gap-3 text-[12px] shrink-0">
                <button
                  type="button"
                  disabled={pending}
                  className="text-muted hover:text-accent"
                  onClick={() =>
                    start(async () => {
                      const res = await testAlertRuleAction(r.id);
                      setNote({ id: r.id, text: res.ok ? "test sent" : res.error, error: !res.ok });
                    })
                  }
                >
                  Send test
                </button>
                <button
                  type="button"
                  disabled={pending}
                  className="text-muted hover:text-fg"
                  onClick={() =>
                    start(async () => void (await toggleAlertRuleAction(r.id, !r.enabled)))
                  }
                >
                  {r.enabled ? "Pause" : "Resume"}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  className="text-muted hover:text-error"
                  onClick={() => start(async () => void (await deleteAlertRuleAction(r.id)))}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <form
          className="flex flex-col gap-3 border border-line rounded-lg p-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1" htmlFor="alert-metric">
              <span className="text-[12px] text-muted">When</span>
              <select
                id="alert-metric"
                value={metric}
                onChange={(e) => {
                  const k = e.target.value as Metric;
                  setMetric(k);
                  setThreshold(String(METRICS[k].def));
                }}
                className={`${fieldCls} h-8`}
              >
                {Object.entries(METRICS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            {!NO_THRESHOLD.has(metric) && (
              <label className="flex flex-col gap-1" htmlFor="alert-threshold">
                <span className="text-[12px] text-muted">Threshold ({m.unit})</span>
                <input
                  id="alert-threshold"
                  inputMode="decimal"
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value.replace(/[^\d.]/g, ""))}
                  className={`${fieldCls} h-8 w-28 font-mono`}
                />
              </label>
            )}
            {m.window && (
              <label className="flex flex-col gap-1" htmlFor="alert-window">
                <span className="text-[12px] text-muted">Over the last (min)</span>
                <input
                  id="alert-window"
                  inputMode="numeric"
                  value={windowMin}
                  onChange={(e) => setWindowMin(e.target.value.replace(/\D/g, ""))}
                  className={`${fieldCls} h-8 w-24 font-mono`}
                />
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1" htmlFor="alert-channel">
              <span className="text-[12px] text-muted">Notify</span>
              <select
                id="alert-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as "slack" | "webhook")}
                className={`${fieldCls} h-8`}
              >
                <option value="slack">Slack (incoming webhook)</option>
                <option value="webhook">Webhook (JSON POST)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 flex-1 min-w-[260px]" htmlFor="alert-url">
              <span className="text-[12px] text-muted">Webhook URL</span>
              <input
                id="alert-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={
                  channel === "slack" ? "https://hooks.slack.com/services/…" : "https://…"
                }
                className={`${fieldCls} h-8`}
              />
            </label>
          </div>
          {note && !note.id && (
            <p role="alert" className="text-error text-[12px]">
              {note.text}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={pending || !url} className={primaryBtn}>
              {pending ? "Saving…" : "Add alert"}
            </button>
            {rules.length > 0 && (
              <button
                type="button"
                className="h-8 px-3 text-muted"
                onClick={() => setAdding(false)}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : (
        <button
          type="button"
          className={`${secondaryBtn} self-start`}
          onClick={() => setAdding(true)}
        >
          + Add alert
        </button>
      )}
    </div>
  );
}
