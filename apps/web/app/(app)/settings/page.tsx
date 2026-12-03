import {
  ALERT_METRICS,
  customPrices,
  formatAlertValue,
  isEventMetric,
  listAlertEvents,
  listAlertRules,
  listApiKeys,
  listProviderKeys,
  listScoreRules,
  projectRedactsPii,
  providerKeyMode,
  unpricedModels,
} from "@agentscope/db";
import type { Metadata } from "next";
import { fmtAgo } from "@/lib/format";
import { db, store } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { setRedactPiiAction } from "../actions";
import { AlertsPanel } from "./alerts-panel";
import { KeysPanel } from "./keys-panel";
import { ModelPricesPanel } from "./model-prices-panel";
import { ProviderKeyPanel } from "./provider-key-panel";
import { ScoreRulesPanel } from "./score-rules-panel";

export const metadata: Metadata = { title: "Settings · AgentScope" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { project } = await requireContext();
  const [keys, providerKeys, rules, events, prices, facets, scoreRules, redactPii] =
    await Promise.all([
      listApiKeys(db, project.projectId),
      listProviderKeys(db, project.projectId),
      listAlertRules(db, project.projectId),
      listAlertEvents(db, project.projectId, 8),
      customPrices(db, project.projectId),
      store.getTraceFacets(project.projectId),
      listScoreRules(db, project.projectId),
      projectRedactsPii(db, project.projectId),
    ]);
  const anthropic = providerKeys.find((k) => k.provider === "anthropic");
  const envKeys = providerKeyMode() === "env";
  const hasKey = envKeys ? !!process.env.ANTHROPIC_API_KEY : !!anthropic;
  const endpoint = process.env.AGENTSCOPE_PUBLIC_INGEST_URL ?? "http://localhost:4000";

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-[880px] mx-auto px-4 py-6 flex flex-col gap-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-[18px] font-semibold tracking-tight">Settings</h1>
          <p className="text-muted">
            Project <span className="text-fg font-medium">{project.projectName}</span> in{" "}
            {project.orgName}
          </p>
        </div>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">API keys</h2>
            <p className="text-muted max-w-[65ch]">
              Your agent uses a key to send traces to this project. A key is shown once when you
              create it; we only store a hash. Revoked keys stop working immediately.
            </p>
          </div>
          <KeysPanel
            now={Date.now()}
            endpoint={endpoint}
            appUrl={process.env.BETTER_AUTH_URL ?? "http://localhost:3000"}
            keys={keys.map((k) => ({
              id: k.id,
              name: k.name,
              prefix: k.prefix,
              scope: k.scope,
              createdAt: k.createdAt.toISOString(),
              lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
              revokedAt: k.revokedAt?.toISOString() ?? null,
            }))}
          />
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">Model provider</h2>
            <p className="text-muted max-w-[65ch]">
              Replays, &quot;Why did this fail?&quot; and online judges call Claude with this key,
              billed to your Anthropic account. It&apos;s encrypted at rest (AES-256-GCM, bound to
              this project), only decrypted by the worker when it needs it, and never shown again.
            </p>
          </div>
          {envKeys ? (
            <p className="text-[13px] bg-surface border border-line rounded-lg px-4 py-3">
              This server uses its own Anthropic key for every project (
              <code className="font-mono">AGENTSCOPE_PROVIDER_KEYS=env</code>
              ), so no project keys are stored.{" "}
              {hasKey ? (
                <span className="text-ok">The server key is set.</span>
              ) : (
                <span className="text-warn">
                  ANTHROPIC_API_KEY isn&apos;t set on the worker: replay, explanations and judges
                  are off.
                </span>
              )}
            </p>
          ) : (
            <ProviderKeyPanel
              current={
                anthropic
                  ? {
                      last4: anthropic.last4,
                      baseUrl: anthropic.baseUrl,
                      updatedAt: anthropic.updatedAt.toISOString(),
                    }
                  : null
              }
            />
          )}
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">Model prices</h2>
            <p className="text-muted max-w-[65ch]">
              Costs use built-in prices for Claude and common OpenAI models. Add a price (USD per 1M
              tokens) for any other model, or to override ours with your contract rate. It applies
              to spans received from about a minute after saving.
            </p>
          </div>
          <ModelPricesPanel
            prices={Object.entries(prices).map(([model, p]) => ({ model, ...p }))}
            unpriced={unpricedModels(facets.models, prices)}
          />
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">Online scoring</h2>
            <p className="text-muted max-w-[65ch]">
              Judge a sample of finished production runs against a rubric, automatically. Failed and
              empty runs score 0 for free; the rest go to Claude Haiku, and to Opus only when Haiku
              is unsure. Scoring stops for the month when a rule hits its budget. Scores show on
              each trace.
            </p>
          </div>
          <ScoreRulesPanel
            hasKey={hasKey}
            agents={facets.names}
            rules={scoreRules.map((r) => ({
              id: r.id,
              name: r.name,
              agent: r.agent,
              samplePercent: Math.round(r.sampleRate * 1000) / 10,
              monthlyBudgetUsd: r.monthlyBudgetUsd,
              spendUsd: r.spendUsd,
              scored: r.scored,
              avgScore: r.avgScore,
              failing: r.failing,
              enabled: r.enabled,
              escalate: r.escalate,
              rubric: r.rubric,
            }))}
          />
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">Alerts</h2>
            <p className="text-muted max-w-[65ch]">
              Get a Slack message (or a JSON webhook) when error rate, p95 duration, cost or trace
              volume crosses a threshold, or when cost per trace jumps above its 7-day normal
              (checked every minute), or when an eval&apos;s score drops against the previous run of
              its dataset. A firing alert repeats at most hourly and sends a ✅ when it recovers. A
              daily digest sums up the last 24 hours.
            </p>
          </div>
          <AlertsPanel
            rules={rules.map((r) => {
              const th = formatAlertValue(r.metric, Number(r.threshold));
              const label = ALERT_METRICS[r.metric].label;
              return {
                id: r.id,
                name: r.name,
                condition:
                  r.metric === "new_issue" || r.metric === "daily_digest"
                    ? label
                    : r.metric === "score_drop"
                      ? `${label} > ${th}`
                      : `${label} > ${th} over ${r.windowMinutes} min`,
                channel: r.channel,
                urlHint: r.urlHint,
                enabled: r.enabled,
                state: isEventMetric(r.metric) ? "ok" : r.state,
                lastValue:
                  r.lastValue === null ? null : formatAlertValue(r.metric, Number(r.lastValue)),
              };
            })}
          />
          {events.length > 0 && (
            <ul className="text-[12px] text-muted flex flex-col gap-1">
              {events.map((e) => (
                <li key={e.id} className="flex gap-2">
                  <span className="text-faint w-16 shrink-0">{fmtAgo(e.createdAt)}</span>
                  <span className="truncate">
                    {e.kind === "fired"
                      ? "🚨"
                      : e.kind === "resolved"
                        ? "✅"
                        : e.kind === "digest"
                          ? "📊"
                          : "🔔"}{" "}
                    {e.message.split("\n")[0]}
                    {!e.delivered && <span className="text-error"> (not delivered)</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-semibold">Privacy</h2>
            <p className="text-muted max-w-[65ch]">
              Mask emails, phone numbers, card numbers, SSNs and API keys / tokens in span inputs,
              outputs and errors before they are stored. Masked text can&apos;t be recovered, and
              spans already stored are not changed. To keep data from ever leaving your servers,
              also use the SDK&apos;s <code className="font-mono text-[12px]">redact</code> option.
            </p>
          </div>
          <form action={setRedactPiiAction} className="flex items-center gap-3">
            <input type="hidden" name="on" value={redactPii ? "0" : "1"} />
            <span
              className={`size-2 rounded-full ${redactPii ? "bg-ok" : "bg-faint"}`}
              aria-hidden
            />
            <span id="pii-state">{redactPii ? "PII masking is on" : "PII masking is off"}</span>
            <button
              type="submit"
              className="ml-2 h-8 px-3 rounded-md border border-line hover:border-accent hover:text-accent font-medium text-[13px]"
            >
              {redactPii ? "Turn off" : "Turn on"}
            </button>
          </form>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-[14px] font-semibold">Project</h2>
          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-faint">Name</dt>
            <dd>{project.projectName}</dd>
            <dt className="text-faint">Project ID</dt>
            <dd className="font-mono text-[12px] break-all">{project.projectId}</dd>
            <dt className="text-faint">Ingest URL</dt>
            <dd className="font-mono text-[12px] break-all">{endpoint}/v1/ingest</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
