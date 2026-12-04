import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { decryptSecret, encryptionKey, encryptSecret, validateBaseUrl } from "./provider-keys.ts";
import { alertEvents, alertRules } from "./schema.ts";
import type { ComponentRow, OverviewPoint } from "./span-store.ts";

export type AlertMetric = (typeof alertRules.$inferSelect)["metric"];
export type AlertRule = typeof alertRules.$inferSelect;

export const ALERT_METRICS: Record<AlertMetric, { label: string; unit: string }> = {
  error_rate: { label: "Error rate", unit: "%" },
  cost_usd: { label: "Cost", unit: "$" },
  p95_ms: { label: "p95 duration", unit: "ms" },
  traces: { label: "Trace volume", unit: "traces" },
  cost_spike: { label: "Cost per trace spike", unit: "× normal" },
  tool_failures: { label: "Tool / skill failure rate", unit: "%" },
  score_drop: { label: "Eval score drop", unit: "pts" },
  new_issue: { label: "New or regressed agent issue", unit: "" },
  daily_digest: { label: "Daily digest", unit: "" },
};

/** How far back "normal" goes for cost_spike. */
export const SPIKE_BASELINE_DAYS = 7;
const DAY_MS = 86_400_000;

/** Rules that fire on an event (experiment saved, issue detected), not on a window. */
export const isEventMetric = (m: AlertMetric) => m === "score_drop" || m === "new_issue";

export interface NewAlertRule {
  name: string;
  metric: AlertMetric;
  /** error_rate and score_drop as fractions (0.1 = 10% / 10 points). */
  threshold: number;
  windowMinutes?: number;
  minTraces?: number;
  cooldownMinutes?: number;
  channel: "slack" | "webhook";
  url: string;
}

/** Validates the webhook URL (https, or localhost in dev) and stores it encrypted. */
export async function createAlertRule(
  db: Db,
  projectId: string,
  r: NewAlertRule,
  key = encryptionKey(),
) {
  const url = validateBaseUrl(r.url);
  if (!url) throw new Error("Webhook URL is required");
  if (!Number.isFinite(r.threshold) || r.threshold < 0) throw new Error("Threshold must be ≥ 0");
  const u = new URL(url);
  const [row] = await db
    .insert(alertRules)
    .values({
      projectId,
      name: r.name.trim().slice(0, 100) || ALERT_METRICS[r.metric].label,
      metric: r.metric,
      threshold: String(r.threshold),
      windowMinutes: Math.min(Math.max(Math.round(r.windowMinutes ?? 15), 1), 1440),
      minTraces: Math.max(Math.round(r.minTraces ?? 5), 0),
      cooldownMinutes: Math.min(Math.max(Math.round(r.cooldownMinutes ?? 60), 1), 10_080),
      channel: r.channel,
      encryptedUrl: encryptSecret(url, key),
      urlHint: `${u.host}/…${u.pathname.slice(-4)}`,
    })
    .returning();
  if (!row) throw new Error("insert failed");
  return row;
}

/** Rules without the secret URL. */
export async function listAlertRules(db: Db, projectId: string) {
  const rows = await db
    .select()
    .from(alertRules)
    .where(eq(alertRules.projectId, projectId))
    .orderBy(alertRules.createdAt);
  return rows.map((r) => {
    const { encryptedUrl, ...rest } = r;
    void encryptedUrl;
    return rest;
  });
}

export async function getAlertRule(db: Db, projectId: string, id: string) {
  const [row] = await db
    .select()
    .from(alertRules)
    .where(and(eq(alertRules.projectId, projectId), eq(alertRules.id, id)));
  return row ?? null;
}

export async function deleteAlertRule(db: Db, projectId: string, id: string) {
  const rows = await db
    .delete(alertRules)
    .where(and(eq(alertRules.projectId, projectId), eq(alertRules.id, id)))
    .returning({ id: alertRules.id });
  return rows.length > 0;
}

export async function setAlertRuleEnabled(db: Db, projectId: string, id: string, enabled: boolean) {
  const rows = await db
    .update(alertRules)
    .set({ enabled, ...(enabled ? {} : { state: "ok" as const }) })
    .where(and(eq(alertRules.projectId, projectId), eq(alertRules.id, id)))
    .returning({ id: alertRules.id });
  return rows.length > 0;
}

/** Enabled rules of every project (the worker's checker). */
export function listEnabledAlertRules(db: Db) {
  return db.select().from(alertRules).where(eq(alertRules.enabled, true));
}

export async function listAlertEvents(db: Db, projectId: string, limit = 20) {
  return db
    .select({
      id: alertEvents.id,
      ruleId: alertEvents.ruleId,
      ruleName: alertRules.name,
      kind: alertEvents.kind,
      value: alertEvents.value,
      message: alertEvents.message,
      delivered: alertEvents.delivered,
      createdAt: alertEvents.createdAt,
    })
    .from(alertEvents)
    .innerJoin(alertRules, eq(alertRules.id, alertEvents.ruleId))
    .where(eq(alertEvents.projectId, projectId))
    .orderBy(desc(alertEvents.createdAt))
    .limit(limit);
}

// ── evaluation (pure) ───────────────────────────────────────────────────────

/**
 * The rule's metric from an overview of its window; null = not enough data to judge.
 * cost_spike also needs `baseline`: the totals of the 7 days before the window.
 */
export function alertMetricValue(
  rule: Pick<AlertRule, "metric" | "minTraces">,
  t: OverviewPoint,
  baseline?: OverviewPoint,
): number | null {
  switch (rule.metric) {
    case "error_rate":
      return t.traces >= Math.max(rule.minTraces, 1) ? t.errors / t.traces : null;
    case "p95_ms":
      return t.traces >= Math.max(rule.minTraces, 1) ? t.p95Ms : null;
    case "cost_usd":
      return t.costUsd;
    case "traces":
      return t.traces;
    case "cost_spike": {
      if (!baseline || t.traces < Math.max(rule.minTraces, 1) || baseline.traces === 0) return null;
      const normal = baseline.costUsd / baseline.traces;
      return normal > 0 ? t.costUsd / t.traces / normal : null;
    }
    case "tool_failures": // per component: see worstComponent
    case "score_drop":
    case "new_issue":
    case "daily_digest":
      return null; // event rules: evaluated when an experiment is saved / an issue is found
  }
}

/**
 * tool_failures: the component (skill / sub-agent / MCP server / tool) with the highest
 * failure rate among those called at least `minCalls` times; null if none qualifies.
 */
export function worstComponent(
  rows: ComponentRow[],
  minCalls: number,
): { row: ComponentRow; rate: number } | null {
  let best: { row: ComponentRow; rate: number } | null = null;
  for (const row of rows) {
    if (row.calls < Math.max(minCalls, 1)) continue;
    const rate = row.errors / row.calls;
    if (!best || rate > best.rate || (rate === best.rate && row.calls > best.row.calls))
      best = { row, rate };
  }
  return best;
}

/** One line for the alert: which component, how often, and its last error. */
export function componentDetail(w: { row: ComponentRow; rate: number }): string {
  const { row } = w;
  const err = row.lastError ? ` Last error: ${row.lastError.split("\n")[0]?.slice(0, 200)}` : "";
  return `${row.component} failed ${row.errors} of ${row.calls} calls.${err}`;
}

export type AlertDecision = "fire" | "resolve" | "none";

/** Fire on crossing (or re-fire after the cooldown while still breaching); resolve once. */
export function decideAlert(
  rule: Pick<AlertRule, "threshold" | "state" | "lastFiredAt" | "cooldownMinutes">,
  value: number | null,
  now: Date,
): AlertDecision {
  if (value === null) return "none";
  const breaching = value > Number(rule.threshold);
  if (!breaching) return rule.state === "firing" ? "resolve" : "none";
  if (rule.state !== "firing") return "fire";
  const last = rule.lastFiredAt?.getTime() ?? 0;
  return now.getTime() - last >= rule.cooldownMinutes * 60_000 ? "fire" : "none";
}

export function formatAlertValue(metric: AlertMetric, v: number | null): string {
  if (v === null) return "—";
  switch (metric) {
    case "error_rate":
    case "tool_failures":
      return `${(v * 100).toFixed(1)}%`;
    case "score_drop":
      return `${Math.round(v * 100)} pts`;
    case "cost_usd":
      return `$${v < 1 ? v.toFixed(4) : v.toFixed(2)}`;
    case "p95_ms":
      return v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`;
    case "cost_spike":
      return `${v.toFixed(1)}× normal`;
    case "traces":
    case "new_issue":
    case "daily_digest":
      return String(Math.round(v));
  }
}

export function alertMessage(o: {
  rule: Pick<AlertRule, "name" | "metric" | "threshold" | "windowMinutes">;
  kind: "fired" | "resolved" | "test";
  value: number | null;
  project: string;
  url?: string;
  detail?: string;
}): string {
  const v = formatAlertValue(o.rule.metric, o.value);
  const th = formatAlertValue(o.rule.metric, Number(o.rule.threshold));
  const window = o.rule.metric === "score_drop" ? "" : ` over the last ${o.rule.windowMinutes} min`;
  const label = ALERT_METRICS[o.rule.metric].label.toLowerCase();
  const head =
    o.kind === "test"
      ? `🔔 Test alert from AgentScope: "${o.rule.name}" is set up.`
      : o.kind === "resolved"
        ? `✅ Resolved: ${o.rule.name} (${o.project}) is back to ${v}${window} (threshold ${th}).`
        : `🚨 ${o.rule.name} (${o.project}): ${label} is ${v}${window}, above ${th}.`;
  return [head, o.detail, o.url].filter(Boolean).join("\n");
}

/** Is a digest due? A new rule sends one right away, then one every 24 h. */
export function digestDue(rule: Pick<AlertRule, "lastFiredAt">, now: Date): boolean {
  return !rule.lastFiredAt || now.getTime() - rule.lastFiredAt.getTime() >= DAY_MS - 60_000;
}

const change = (now: number, before: number) => {
  if (before === 0) return now === 0 ? "" : " (new)";
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? " (same)" : ` (${pct > 0 ? "+" : ""}${pct}%)`;
};

/** The daily digest: the last 24 h vs the 24 h before, plus open issues. */
export function digestMessage(o: {
  project: string;
  today: OverviewPoint;
  yesterday: OverviewPoint;
  openIssues: number;
  url?: string;
}): string {
  const { today: t, yesterday: y } = o;
  const err = (p: OverviewPoint) => (p.traces ? p.errors / p.traces : 0);
  const lines = [
    `📊 AgentScope daily digest: ${o.project}`,
    `• ${t.traces} traces${change(t.traces, y.traces)}`,
    `• ${formatAlertValue("error_rate", err(t))} errors (was ${formatAlertValue("error_rate", err(y))})`,
    `• ${formatAlertValue("cost_usd", t.costUsd)} spent${change(t.costUsd, y.costUsd)}`,
    `• p95 ${formatAlertValue("p95_ms", t.p95Ms)} (was ${formatAlertValue("p95_ms", y.p95Ms)})`,
    `• ${o.openIssues} open agent issue${o.openIssues === 1 ? "" : "s"}`,
  ];
  return [...lines, o.url].filter(Boolean).join("\n");
}

/** POSTs to Slack (`{text}`) or a generic webhook (JSON). 5 s timeout; never throws. */
export async function deliverAlert(
  channel: "slack" | "webhook",
  url: string,
  payload: { text: string; rule: string; metric: string; value: number | null; kind: string },
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(channel === "slack" ? { text: payload.text } : payload),
      signal: AbortSignal.timeout(5000),
      redirect: "manual",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function alertUrl(rule: Pick<AlertRule, "encryptedUrl">, key = encryptionKey()) {
  return decryptSecret(rule.encryptedUrl, key);
}

/** Records a state change (fired/resolved) and an event row. */
export async function recordAlert(
  db: Db,
  rule: AlertRule,
  o: {
    kind: "fired" | "resolved" | "test" | "digest";
    value: number | null;
    message: string;
    delivered: boolean;
    now: Date;
  },
) {
  if (o.kind === "digest")
    await db
      .update(alertRules)
      .set({ lastFiredAt: o.now, lastCheckedAt: o.now })
      .where(eq(alertRules.id, rule.id));
  else if (o.kind !== "test")
    await db
      .update(alertRules)
      .set({
        state: o.kind === "fired" ? "firing" : "ok",
        lastValue: o.value === null ? null : String(o.value),
        ...(o.kind === "fired" ? { lastFiredAt: o.now } : {}),
        lastCheckedAt: o.now,
      })
      .where(eq(alertRules.id, rule.id));
  await db.insert(alertEvents).values({
    ruleId: rule.id,
    projectId: rule.projectId,
    kind: o.kind,
    value: o.value === null ? null : String(o.value),
    message: o.message.slice(0, 2000),
    delivered: o.delivered,
  });
}

export async function touchAlertRule(db: Db, rule: AlertRule, value: number | null, now: Date) {
  await db
    .update(alertRules)
    .set({ lastValue: value === null ? null : String(value), lastCheckedAt: now })
    .where(eq(alertRules.id, rule.id));
}
