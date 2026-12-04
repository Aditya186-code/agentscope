import {
  type AlertRule,
  alertMessage,
  alertMetricValue,
  type ComponentRow,
  componentDetail,
  decideAlert,
  deliverAlert,
  digestDue,
  digestMessage,
  isEventMetric,
  type OverviewPoint,
  SPIKE_BASELINE_DAYS,
  worstComponent,
} from "@agentscope/db";

export interface AlertDeps {
  rules: () => Promise<AlertRule[]>;
  /** Totals for one project over [since, until). */
  totals: (projectId: string, since: Date, until: Date) => Promise<OverviewPoint>;
  projectName: (projectId: string) => Promise<string>;
  /** Skills / sub-agents / MCP servers / tools over [since, until) (tool_failures). */
  components?: (projectId: string, since: Date, until: Date) => Promise<ComponentRow[]>;
  /** Open agent issues (daily digest). */
  openIssues?: (projectId: string) => Promise<number>;
  url: (rule: AlertRule) => string;
  record: (
    rule: AlertRule,
    o: {
      kind: "fired" | "resolved" | "digest";
      value: number | null;
      message: string;
      delivered: boolean;
      now: Date;
    },
  ) => Promise<void>;
  touch: (rule: AlertRule, value: number | null, now: Date) => Promise<void>;
  fetch?: typeof fetch;
  appUrl?: string;
  now?: () => Date;
}

/**
 * One pass over every enabled metric rule: compute its window, decide, notify.
 * Rules sharing a project + window share one query. Never throws per rule.
 */
export async function checkAlerts(
  d: AlertDeps,
): Promise<{ fired: number; resolved: number; digests: number }> {
  const now = d.now?.() ?? new Date();
  const rules = (await d.rules()).filter((r) => !isEventMetric(r.metric));
  const cache = new Map<string, Promise<OverviewPoint>>();
  /** Totals for [now - fromMin, now - toMin), shared by rules asking for the same range. */
  const totals = (projectId: string, fromMin: number, toMin = 0) => {
    const key = `${projectId}:${fromMin}:${toMin}`;
    let hit = cache.get(key);
    if (!hit) {
      const at = (min: number) => new Date(now.getTime() - min * 60_000);
      hit = d.totals(projectId, at(fromMin), at(toMin));
      cache.set(key, hit);
    }
    return hit;
  };
  let fired = 0;
  let resolved = 0;
  let digests = 0;
  const app = d.appUrl?.replace(/\/$/, "");
  for (const rule of rules) {
    try {
      if (rule.metric === "daily_digest") {
        if (!digestDue(rule, now)) continue;
        const [today, yesterday, openIssues, project] = await Promise.all([
          totals(rule.projectId, 1440),
          totals(rule.projectId, 2880, 1440),
          d.openIssues?.(rule.projectId) ?? 0,
          d.projectName(rule.projectId),
        ]);
        const message = digestMessage({
          project,
          today,
          yesterday,
          openIssues,
          url: app ? `${app}/overview` : undefined,
        });
        const delivered = await deliverAlert(
          rule.channel,
          d.url(rule),
          {
            text: message,
            rule: rule.name,
            metric: rule.metric,
            value: today.traces,
            kind: "digest",
          },
          d.fetch,
        );
        await d.record(rule, { kind: "digest", value: today.traces, message, delivered, now });
        digests++;
        continue;
      }
      const w = rule.windowMinutes;
      if (rule.metric === "tool_failures") {
        if (!d.components) continue;
        const at = (min: number) => new Date(now.getTime() - min * 60_000);
        const worst = worstComponent(
          await d.components(rule.projectId, at(w), now),
          rule.minTraces,
        );
        const value = worst ? worst.rate : null;
        const decision = decideAlert(rule, value ?? 0, now);
        if (decision === "none") {
          await d.touch(rule, value, now);
          continue;
        }
        const kind = decision === "fire" ? "fired" : "resolved";
        const message = alertMessage({
          rule,
          kind,
          value: value ?? 0,
          project: await d.projectName(rule.projectId),
          detail: kind === "fired" && worst ? componentDetail(worst) : undefined,
          url: app ? `${app}/tools` : undefined,
        });
        const delivered = await deliverAlert(
          rule.channel,
          d.url(rule),
          { text: message, rule: rule.name, metric: rule.metric, value, kind },
          d.fetch,
        );
        await d.record(rule, { kind, value, message, delivered, now });
        if (kind === "fired") fired++;
        else resolved++;
        continue;
      }
      const value = alertMetricValue(
        rule,
        await totals(rule.projectId, w),
        rule.metric === "cost_spike"
          ? await totals(rule.projectId, w + SPIKE_BASELINE_DAYS * 1440, w)
          : undefined,
      );
      const decision = decideAlert(rule, value, now);
      if (decision === "none") {
        await d.touch(rule, value, now);
        continue;
      }
      const kind = decision === "fire" ? "fired" : "resolved";
      const message = alertMessage({
        rule,
        kind,
        value,
        project: await d.projectName(rule.projectId),
        url: app ? `${app}/overview` : undefined,
      });
      const delivered = await deliverAlert(
        rule.channel,
        d.url(rule),
        { text: message, rule: rule.name, metric: rule.metric, value, kind },
        d.fetch,
      );
      await d.record(rule, { kind, value, message, delivered, now });
      if (kind === "fired") fired++;
      else resolved++;
    } catch (err) {
      console.warn(
        `alert rule ${rule.id} check failed: ${err instanceof Error ? err.message : err}`,
      );
    }
  }
  return { fired, resolved, digests };
}

export interface ScoreDropDeps {
  rules: () => Promise<AlertRule[]>;
  /** Overall score of the previous experiment on the same dataset (null if none). */
  previous: () => Promise<{ id: string; name: string; overall: number | null } | null>;
  projectName: () => Promise<string>;
  url: (rule: AlertRule) => string;
  record: AlertDeps["record"];
  fetch?: typeof fetch;
  appUrl?: string;
  now?: () => Date;
}

/** After an experiment is saved: alert when its score dropped more than a rule allows. */
export async function checkScoreDrop(
  experiment: { id: string; name: string; overall: number | null },
  d: ScoreDropDeps,
): Promise<number> {
  const rules = (await d.rules()).filter((r) => r.metric === "score_drop" && r.enabled);
  if (rules.length === 0 || experiment.overall === null) return 0;
  const prev = await d.previous();
  if (!prev || prev.overall === null) return 0;
  const drop = prev.overall - experiment.overall;
  let fired = 0;
  for (const rule of rules) {
    if (!(drop > Number(rule.threshold))) continue;
    const app = d.appUrl?.replace(/\/$/, "");
    const message = alertMessage({
      rule,
      kind: "fired",
      value: drop,
      project: await d.projectName(),
      detail: `"${experiment.name}" scored ${Math.round(experiment.overall * 100)}% vs ${Math.round(prev.overall * 100)}% for "${prev.name}".`,
      url: app ? `${app}/experiments/compare?a=${prev.id}&b=${experiment.id}` : undefined,
    });
    const delivered = await deliverAlert(
      rule.channel,
      d.url(rule),
      { text: message, rule: rule.name, metric: rule.metric, value: drop, kind: "fired" },
      d.fetch,
    );
    await d.record(rule, {
      kind: "fired",
      value: drop,
      message,
      delivered,
      now: d.now?.() ?? new Date(),
    });
    fired++;
  }
  return fired;
}
