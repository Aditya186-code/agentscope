import {
  type AlertRule,
  alertMessage,
  alertMetricValue,
  decideAlert,
  deliverAlert,
  isEventMetric,
  type OverviewPoint,
} from "@agentscope/db";

export interface AlertDeps {
  rules: () => Promise<AlertRule[]>;
  /** Totals for one project over [since, until). */
  totals: (projectId: string, since: Date, until: Date) => Promise<OverviewPoint>;
  projectName: (projectId: string) => Promise<string>;
  url: (rule: AlertRule) => string;
  record: (
    rule: AlertRule,
    o: {
      kind: "fired" | "resolved";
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
export async function checkAlerts(d: AlertDeps): Promise<{ fired: number; resolved: number }> {
  const now = d.now?.() ?? new Date();
  const rules = (await d.rules()).filter((r) => !isEventMetric(r.metric));
  const cache = new Map<string, Promise<OverviewPoint>>();
  let fired = 0;
  let resolved = 0;
  for (const rule of rules) {
    try {
      const key = `${rule.projectId}:${rule.windowMinutes}`;
      if (!cache.has(key))
        cache.set(
          key,
          d.totals(rule.projectId, new Date(now.getTime() - rule.windowMinutes * 60_000), now),
        );
      const value = alertMetricValue(rule, await (cache.get(key) as Promise<OverviewPoint>));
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
        url: d.appUrl ? `${d.appUrl.replace(/\/$/, "")}/overview` : undefined,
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
  return { fired, resolved };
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
