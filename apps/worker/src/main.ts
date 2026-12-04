import { createServer } from "node:http";
import {
  alertUrl,
  applyRetention,
  countOpenIssues,
  createClickHouse,
  createDb,
  createSpanStore,
  customPrices,
  deliverAlert,
  enabledScoreRules,
  getProviderKey,
  hasOnlineScore,
  latestExperiment,
  listEnabledAlertRules,
  ONLINE_ESCALATE_MODEL,
  projectRedactsPii,
  projects,
  purgeDeletedProjects,
  recordAlert,
  recordDetection,
  redactEvents,
  ruleSpend,
  saveExperiment,
  saveExplanation,
  saveFeedback,
  saveOnlineScore,
  spanStoreKind,
  touchAlertRule,
} from "@agentscope/db";
import { summarize } from "@agentscope/evals";
import { calculateCost, type ModelPrice } from "@agentscope/pricing";
import {
  EXPERIMENT_QUEUE,
  EXPLAIN_QUEUE,
  type ExperimentJob,
  type ExplainJob,
  FEEDBACK_QUEUE,
  type FeedbackJob,
  INGEST_QUEUE,
  type IngestJob,
  REPLAY_QUEUE,
  type ReplayJob,
  workerConnection,
} from "@agentscope/queue";
import type { ModelResponse, Request } from "@agentscope/replay";
import type { IngestEvent } from "@agentscope/schema";
import Anthropic from "@anthropic-ai/sdk";
import { UnrecoverableError, Worker } from "bullmq";
import { eq } from "drizzle-orm";
import { checkAlerts, checkScoreDrop } from "./alerts.ts";
import { type ExplainResponse, runExplainJob } from "./explain.ts";
import { issueAlertText, SCAN_DELAY_MS, scanDueTraces, traceIdsOf } from "./issues.ts";
import { scoreFinishedRun } from "./online.ts";
import { createBatcher } from "./process.ts";
import { runReplayJob } from "./replay.ts";

const { DATABASE_URL, REDIS_URL, WORKER_CONCURRENCY = "64" } = process.env;
if (!DATABASE_URL || !REDIS_URL) {
  throw new Error("DATABASE_URL and REDIS_URL must be set (copy .env.example to .env)");
}

const { db, client: sql } = createDb(DATABASE_URL, { max: 10 });
const store = createSpanStore(db);
// Agent Issues: every written trace is (re)scheduled for a scan SCAN_DELAY_MS later, so a
// run is scanned once it goes quiet. A Redis sorted set (score = due time) shared by replicas.
const ISSUE_SCAN_KEY = "agentscope:issue-scan";
const scanConn = workerConnection(REDIS_URL);
// Custom model prices per project (Settings → Model prices), cached for 60 s.
const priceCache = new Map<string, { at: number; prices: Promise<Record<string, ModelPrice>> }>();
const pricesFor = (projectId: string) => {
  const hit = priceCache.get(projectId);
  if (hit && Date.now() - hit.at < 60_000) return hit.prices;
  const prices = customPrices(db, projectId).catch(() => ({}));
  priceCache.set(projectId, { at: Date.now(), prices });
  return prices;
};
// Settings → Privacy: mask PII before anything is stored. Cached for 60 s like prices.
const piiCache = new Map<string, { at: number; on: Promise<boolean> }>();
const redactsPii = (projectId: string) => {
  const hit = piiCache.get(projectId);
  if (hit && Date.now() - hit.at < 60_000) return hit.on;
  // Fail closed: if the setting can't be read, mask rather than risk storing PII.
  const on = projectRedactsPii(db, projectId).catch(() => true);
  piiCache.set(projectId, { at: Date.now(), on });
  return on;
};
const pricedStore = {
  writeEvents: async (projectId: string, events: IngestEvent[]) => {
    const [prices, redact] = await Promise.all([pricesFor(projectId), redactsPii(projectId)]);
    return store.writeEvents(projectId, redact ? redactEvents(events) : events, { prices });
  },
};

const batcher = createBatcher(pricedStore, {
  onWritten: (projectId, events) => {
    const at = Date.now() + SCAN_DELAY_MS;
    const ids = traceIdsOf(events);
    if (ids.length)
      scanConn
        .zadd(ISSUE_SCAN_KEY, ...ids.flatMap((t) => [at, `${projectId}:${t}`]))
        .catch((err) => console.warn("issue scan schedule failed", err.message));
  },
});

// High concurrency is cheap here: jobs mostly wait in the batcher for a shared write.
const worker = new Worker<IngestJob>(
  INGEST_QUEUE,
  async (job) => {
    try {
      return await batcher.add(job.data);
    } catch (err) {
      // Project deleted since the batch was accepted (FK violation): retrying can't help.
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e.code ?? e.cause?.code) === "23503") throw new UnrecoverableError("project gone");
      throw err;
    }
  },
  {
    connection: workerConnection(REDIS_URL),
    concurrency: Number(WORKER_CONCURRENCY),
  },
);

// Replays: re-run an LLM step with the project's own provider key (decrypted here only).
const replayWorker = new Worker<ReplayJob>(
  REPLAY_QUEUE,
  async (job) =>
    runReplayJob(job.data, {
      store,
      modelFor: async (projectId) => {
        const key = await getProviderKey(db, projectId, "anthropic");
        if (!key) return null;
        const client = new Anthropic({
          apiKey: key.apiKey,
          baseURL: key.baseUrl ?? undefined,
          maxRetries: 2,
        });
        // Streaming + finalMessage: no request timeouts on long generations.
        return async (req: Request) => {
          const params = req as never;
          const msg = req.betas
            ? await client.beta.messages.stream(params).finalMessage()
            : await client.messages.stream(params).finalMessage();
          return msg as unknown as ModelResponse;
        };
      },
    }),
  { connection: workerConnection(REDIS_URL), concurrency: 4 },
);
replayWorker.on("completed", (job, r) =>
  console.log(`replay ${job.data.replayTraceId}: ${r.status}${r.reason ? ` (${r.reason})` : ""}`),
);
replayWorker.on("failed", (job, err) => console.warn(`replay ${job?.id} crashed: ${err.message}`));

// "Why did this fail?": one Claude call per request with the project's key (decrypted here only).
const explainWorker = new Worker<ExplainJob>(
  EXPLAIN_QUEUE,
  async (job) => {
    await runExplainJob(job.data, {
      load: (projectId, traceId) => store.getTrace(projectId, traceId),
      modelFor: async (projectId) => {
        const key = await getProviderKey(db, projectId, "anthropic");
        if (!key) return null;
        const client = new Anthropic({
          apiKey: key.apiKey,
          baseURL: key.baseUrl ?? undefined,
          maxRetries: 2,
        });
        return async (req) =>
          (await client.messages.stream(req as never).finalMessage()) as unknown as ExplainResponse;
      },
      save: (o) => saveExplanation(db, job.data.projectId, job.data.traceId, job.data.requestId, o),
    });
  },
  { connection: workerConnection(REDIS_URL), concurrency: 4 },
);

// End-user feedback (POST /v1/feedback): one small upsert per job.
const feedbackWorker = new Worker<FeedbackJob>(
  FEEDBACK_QUEUE,
  async (job) => {
    try {
      await saveFeedback(db, job.data.projectId, job.data.feedback);
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e.code ?? e.cause?.code) === "23503") throw new UnrecoverableError("project gone");
      throw err;
    }
  },
  { connection: workerConnection(REDIS_URL), concurrency: 8 },
);

// Uploaded experiments: compute the summary once here, so list pages read one row.
const experimentWorker = new Worker<ExperimentJob>(
  EXPERIMENT_QUEUE,
  async (job) => {
    const { projectId, upload } = job.data;
    try {
      const summary = summarize(upload.results);
      const saved = await saveExperiment(db, projectId, upload, { ...summary });
      if (saved && upload.datasetId)
        await checkScoreDrop(
          { id: upload.id, name: upload.name, overall: summary.overall },
          {
            rules: async () => (await rulesFor(projectId)).filter((r) => r.metric === "score_drop"),
            previous: async () => {
              const prev = await latestExperiment(db, projectId, {
                datasetId: upload.datasetId as string,
                excludeId: upload.id,
              });
              const overall = (prev?.summary as { overall?: number | null } | undefined)?.overall;
              return prev ? { id: prev.id, name: prev.name, overall: overall ?? null } : null;
            },
            projectName: () => projectName(projectId),
            url: (r) => alertUrl(r),
            record: (r, o) => recordAlert(db, r, o),
            appUrl: APP_URL,
          },
        ).catch((err) => console.warn("score-drop alert failed", err));
      return saved;
    } catch (err) {
      // Project deleted after the upload was accepted: retrying can't help.
      if ((err as { cause?: { code?: string } }).cause?.code === "23503")
        throw new UnrecoverableError(`project ${projectId} no longer exists`);
      throw err;
    }
  },
  { connection: workerConnection(REDIS_URL), concurrency: 4 },
);
experimentWorker.on("completed", (job) =>
  console.log(
    `experiment "${job.data.upload.name}" saved (${job.data.upload.results.length} results)`,
  ),
);
experimentWorker.on("failed", (job, err) =>
  console.warn(`experiment ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
);

// ── Alerts ─────────────────────────────────────────────────────────────────
const APP_URL = process.env.AGENTSCOPE_APP_URL ?? process.env.BETTER_AUTH_URL;
const rulesFor = async (projectId: string) =>
  (await listEnabledAlertRules(db)).filter((r) => r.projectId === projectId);
const projectName = async (projectId: string) => {
  const [p] = await db
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId));
  return p?.name ?? "project";
};
const lockConn = workerConnection(REDIS_URL);
// Every minute; a Redis lock makes sure only one worker replica runs the check.
setInterval(async () => {
  const got = await lockConn
    .set("agentscope:alerts-lock", "1", "PX", 55_000, "NX")
    .catch(() => null);
  if (got !== "OK") return;
  const r = await checkAlerts({
    rules: () => listEnabledAlertRules(db),
    totals: async (projectId, since, until) =>
      (await store.getOverview(projectId, { since, until, bucketSeconds: 86_400 })).totals,
    projectName,
    openIssues: (projectId) => countOpenIssues(db, projectId),
    // Production runs only: eval runs fail on purpose.
    components: (projectId, since, until) =>
      store.getComponents(projectId, { since, until, env: "prod" }),
    url: (rule) => alertUrl(rule),
    record: (rule, o) => recordAlert(db, rule, o),
    touch: (rule, v, now) => touchAlertRule(db, rule, v, now),
    appUrl: APP_URL,
  }).catch((err) => {
    console.warn("alert check failed", err);
    return { fired: 0, resolved: 0, digests: 0 };
  });
  if (r.fired || r.resolved || r.digests)
    console.log(`alerts: ${r.fired} fired, ${r.resolved} resolved, ${r.digests} digests`);
}, 60_000).unref();

// Online scoring: finished runs are judged in the background (bounded, never blocks the scan).
const ruleCache = new Map<string, { at: number; rules: ReturnType<typeof enabledScoreRules> }>();
const scoreRulesFor = (projectId: string) => {
  const hit = ruleCache.get(projectId);
  if (hit && Date.now() - hit.at < 30_000) return hit.rules;
  const rules = enabledScoreRules(db, projectId).catch(() => []);
  ruleCache.set(projectId, { at: Date.now(), rules });
  return rules;
};
const scoreQueue: Array<() => Promise<unknown>> = [];
let scoring = 0;
const pumpScores = () => {
  while (scoring < 4 && scoreQueue.length) {
    const next = scoreQueue.shift() as () => Promise<unknown>;
    scoring++;
    next().finally(() => {
      scoring--;
      pumpScores();
    });
  }
};
const onlineDeps = {
  rules: scoreRulesFor,
  already: (ruleId: string, traceId: string) => hasOnlineScore(db, ruleId, traceId),
  spend: (ruleId: string) => ruleSpend(db, ruleId),
  judge: async (projectId: string) => {
    const key = await getProviderKey(db, projectId, "anthropic");
    if (!key) return null;
    const client = new Anthropic({
      apiKey: key.apiKey,
      baseURL: key.baseUrl ?? undefined,
      maxRetries: 2,
    });
    return async (req: { model: string; system: string; prompt: string }) => {
      const res = await client.messages.create({
        model: req.model,
        max_tokens: 400,
        system: req.system,
        messages: [{ role: "user", content: req.prompt }],
      });
      const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      const costUsd = calculateCost(res.model, {
        promptTokens: res.usage.input_tokens,
        completionTokens: res.usage.output_tokens,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      });
      return { text, costUsd: costUsd ?? 0 };
    };
  },
  save: (projectId: string, s: Parameters<typeof saveOnlineScore>[2]) =>
    saveOnlineScore(db, projectId, s),
  escalateModel: ONLINE_ESCALATE_MODEL,
};

const maxRunCost = Number(process.env.AGENTSCOPE_ISSUE_MAX_RUN_COST ?? 1);
let scanning = false;
setInterval(async () => {
  if (scanning) return;
  scanning = true;
  try {
    const r = await scanDueTraces({
      due: async (limit) => {
        const members = await scanConn.zrangebyscore(
          ISSUE_SCAN_KEY,
          "-inf",
          Date.now(),
          "LIMIT",
          0,
          limit,
        );
        const claimed: { projectId: string; traceId: string }[] = [];
        for (const m of members) {
          // ZREM returning 1 means this replica claimed it.
          if (!(await scanConn.zrem(ISSUE_SCAN_KEY, m))) continue;
          const i = m.indexOf(":");
          claimed.push({ projectId: m.slice(0, i), traceId: m.slice(i + 1) });
        }
        return claimed;
      },
      load: (projectId, traceId) => store.getTrace(projectId, traceId),
      record: (projectId, traceId, d) => recordDetection(db, projectId, traceId, d),
      requeue: async (projectId, traceId, at) => {
        await scanConn.zadd(ISSUE_SCAN_KEY, at, `${projectId}:${traceId}`);
      },
      notify: async (projectId, issue, event) => {
        const rules = (await rulesFor(projectId)).filter((r) => r.metric === "new_issue");
        if (rules.length === 0) return;
        const text = issueAlertText({
          issue,
          event,
          project: await projectName(projectId),
          appUrl: APP_URL,
        });
        for (const rule of rules) {
          const delivered = await deliverAlert(rule.channel, alertUrl(rule), {
            text,
            rule: rule.name,
            metric: "new_issue",
            value: issue.count,
            kind: event,
          });
          await recordAlert(db, rule, {
            kind: "fired",
            value: issue.count,
            message: text,
            delivered,
            now: new Date(),
          });
        }
      },
      detect: { maxCostUsd: Number.isFinite(maxRunCost) ? maxRunCost : 1 },
      onFinished: (projectId, traceId, root) => {
        if (scoreQueue.length > 1000) return; // shed load rather than grow without bound
        scoreQueue.push(() => scoreFinishedRun(projectId, traceId, root, onlineDeps));
        pumpScores();
      },
    });
    if (r.detected) console.log(`issues: ${r.detected} detections in ${r.scanned} traces`);
  } catch (err) {
    console.warn("issue scan failed", err);
  } finally {
    scanning = false;
  }
}, 5_000).unref();

// One summary line per 10 s of activity, not one per job.
let done = 0;
let spans = 0;
let maxLag = 0;
worker.on("completed", (_job, r) => {
  done++;
  spans += r.spans;
  maxLag = Math.max(maxLag, r.lagMs);
});
worker.on("failed", (job, err) =>
  console.warn(`ingest job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
);
setInterval(() => {
  if (!done) return;
  console.log(`worker: ${done} batches, ${spans} spans stored, max lag ${maxLag} ms`);
  done = spans = maxLag = 0;
}, 10_000).unref();

// Deleted projects: remove their spans from ClickHouse (no FK cascade there).
if (spanStoreKind() === "clickhouse") {
  const ch = createClickHouse(process.env.CLICKHOUSE_URL as string);
  const purge = () =>
    purgeDeletedProjects(ch, async () =>
      (await db.select({ id: projects.id }).from(projects)).map((p) => p.id),
    )
      .then((gone) => gone.length && console.log(`purged spans of ${gone.length} deleted projects`))
      .catch((err) => console.warn("purge failed", err));
  setTimeout(purge, 5_000).unref();
  setInterval(purge, 60 * 60_000).unref();
}

// Per-project retention (Settings → Privacy): delete traces older than N days, hourly.
const sweepRetention = () =>
  applyRetention(db, store)
    .then((r) => {
      for (const p of r) console.log(`retention: deleted ${p.deleted} traces of ${p.projectId}`);
    })
    .catch((err) => console.warn("retention sweep failed", err));
setTimeout(sweepRetention, 10_000).unref();
setInterval(sweepRetention, 60 * 60_000).unref();

console.log(
  `worker consuming "${INGEST_QUEUE}" → ${spanStoreKind()} (concurrency ${WORKER_CONCURRENCY})`,
);

// Optional liveness/readiness probe for platforms that need one (Fly, Kubernetes):
// 200 when Redis and Postgres answer and the ingest worker is running.
const healthPort = Number(process.env.WORKER_HEALTH_PORT ?? 0);
const health = healthPort
  ? createServer(async (req, res) => {
      if (req.url !== "/health") return void res.writeHead(404).end();
      const [redisUp, pgUp] = await Promise.all([
        lockConn.ping().then(
          () => true,
          () => false,
        ),
        sql`select 1`.then(
          () => true,
          () => false,
        ),
      ]);
      const ok = redisUp && pgUp && worker.isRunning();
      res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: ok ? "ok" : "degraded", redis: redisUp, postgres: pgUp }));
    }).listen(healthPort, () => console.log(`worker health on :${healthPort}/health`))
  : null;

const shutdown = async () => {
  health?.close();
  await Promise.all([
    worker.close(),
    replayWorker.close(),
    experimentWorker.close(),
    feedbackWorker.close(),
    explainWorker.close(),
  ]);
  lockConn.disconnect();
  scanConn.disconnect();
  await batcher.flush();
  await sql.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
