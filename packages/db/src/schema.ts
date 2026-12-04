import type { SpanStatus, SpanType } from "@agentscope/schema";
import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { IssueKind } from "./issue-detect.ts";

const tz = { withTimezone: true } as const;

/** ingest: send spans · read: Read API / MCP · feedback: only POST /v1/feedback (safe in a browser). */
export type ApiKeyScope = "ingest" | "read" | "feedback";

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: timestamp("created_at", tz).notNull().defaultNow(),
});

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    /** Settings → Privacy: mask emails, phones, cards, secrets in span payloads before storing. */
    redactPii: boolean("redact_pii").notNull().default(false),
    /** Settings → Privacy: delete traces older than this many days (null = keep forever). */
    retentionDays: integer("retention_days"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("projects_org_slug_idx").on(t.orgId, t.slug)],
);

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** First chars of the key, shown in the UI to identify it. */
  prefix: text("prefix").notNull(),
  /** SHA-256 of the full key. The raw key is never stored. */
  keyHash: text("key_hash").notNull().unique(),
  /** "ingest": send spans + CI evals. "read": the read API / MCP server only. */
  scope: text("scope").notNull().default("ingest").$type<ApiKeyScope>(),
  createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", tz),
  revokedAt: timestamp("revoked_at", tz),
});

/**
 * LLM provider keys a project uses for replay (and LLM judges later).
 * The key is AES-256-GCM encrypted (see provider-keys.ts); only the last 4
 * characters are kept in clear for the UI.
 */
export const providerKeys = pgTable(
  "provider_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().$type<"anthropic">(),
    encryptedKey: text("encrypted_key").notNull(),
    last4: text("last4").notNull(),
    /** Optional gateway/proxy URL (https; http://localhost allowed outside production). */
    baseUrl: text("base_url"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("provider_keys_project_provider_idx").on(t.projectId, t.provider)],
);

/** A named set of test cases (input + optional expected output) for experiments. */
export const datasets = pgTable(
  "datasets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("datasets_project_name_idx").on(t.projectId, t.name)],
);

export const datasetItems = pgTable(
  "dataset_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Insertion order (imports keep their line order). */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    datasetId: uuid("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    input: jsonb("input").$type<unknown>(),
    expected: jsonb("expected").$type<unknown>(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    /** Set when the item came from "Add to dataset" on a trace. */
    sourceTraceId: text("source_trace_id"),
    sourceSpanId: text("source_span_id"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [index("dataset_items_dataset_idx").on(t.datasetId, t.seq)],
);

/** One run of an agent over a dataset, uploaded by the CLI. Scorer configs travel with it. */
export const experiments = pgTable(
  "experiments",
  {
    id: uuid("id").primaryKey(), // client-generated: retried uploads are idempotent
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    datasetId: uuid("dataset_id").references(() => datasets.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    gitSha: text("git_sha"),
    branch: text("branch"),
    scorers: jsonb("scorers").$type<unknown[]>().notNull().default([]),
    metadata: jsonb("metadata").$type<Record<string, string>>().notNull().default({}),
    /** ExperimentSummary from @agentscope/evals, computed on write. */
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [
    index("experiments_project_idx").on(t.projectId, t.createdAt),
    index("experiments_dataset_idx").on(t.datasetId, t.createdAt),
  ],
);

export const experimentResults = pgTable(
  "experiment_results",
  {
    experimentId: uuid("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    itemId: text("item_id"),
    input: jsonb("input").$type<unknown>(),
    expected: jsonb("expected").$type<unknown>(),
    output: jsonb("output").$type<unknown>(),
    error: text("error"),
    traceId: text("trace_id"),
    scores: jsonb("scores").$type<Record<string, { score: number; reason?: string }>>().notNull(),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8 }),
    latencyMs: integer("latency_ms"),
  },
  (t) => [primaryKey({ columns: [t.experimentId, t.position] })],
);

/** Alert rules: a metric over a window crosses a threshold → Slack / webhook. */
export const alertRules = pgTable(
  "alert_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** error_rate (0–1) · cost_usd · p95_ms · traces · cost_spike (× normal cost/trace) · tool_failures (worst tool/skill/MCP failure rate, 0–1) · score_drop (points, 0–1) · new_issue (event) · daily_digest (every 24 h) */
    metric: text("metric")
      .notNull()
      .$type<
        | "error_rate"
        | "cost_usd"
        | "p95_ms"
        | "traces"
        | "cost_spike"
        | "tool_failures"
        | "score_drop"
        | "new_issue"
        | "daily_digest"
      >(),
    threshold: numeric("threshold", { precision: 18, scale: 6 }).notNull(),
    windowMinutes: integer("window_minutes").notNull().default(15),
    /** Minimum traces in the window before error_rate / p95 rules can fire (calls for tool_failures). */
    minTraces: integer("min_traces").notNull().default(5),
    cooldownMinutes: integer("cooldown_minutes").notNull().default(60),
    channel: text("channel").notNull().$type<"slack" | "webhook">(),
    /** AES-GCM encrypted (Slack webhook URLs are secrets). */
    encryptedUrl: text("encrypted_url").notNull(),
    urlHint: text("url_hint").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    state: text("state").notNull().default("ok").$type<"ok" | "firing">(),
    lastValue: numeric("last_value", { precision: 18, scale: 6 }),
    lastFiredAt: timestamp("last_fired_at", tz),
    lastCheckedAt: timestamp("last_checked_at", tz),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [index("alert_rules_project_idx").on(t.projectId)],
);

export const alertEvents = pgTable(
  "alert_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => alertRules.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    kind: text("kind").notNull().$type<"fired" | "resolved" | "test" | "digest">(),
    value: numeric("value", { precision: 18, scale: 6 }),
    message: text("message").notNull(),
    delivered: boolean("delivered").notNull(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [index("alert_events_rule_idx").on(t.ruleId, t.createdAt)],
);

/** Agent Issues: detections grouped by fingerprint (see issue-detect.ts). */
export const issues = pgTable(
  "issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    kind: text("kind").notNull().$type<IssueKind>(),
    title: text("title").notNull(),
    agent: text("agent").notNull(),
    culprit: text("culprit"),
    status: text("status").notNull().default("open").$type<"open" | "resolved" | "ignored">(),
    /** Distinct traces seen. */
    count: integer("count").notNull().default(0),
    firstSeen: timestamp("first_seen", tz).notNull().defaultNow(),
    lastSeen: timestamp("last_seen", tz).notNull().defaultNow(),
    lastTraceId: text("last_trace_id"),
    lastSpanId: text("last_span_id"),
    resolvedAt: timestamp("resolved_at", tz),
  },
  (t) => [
    uniqueIndex("issues_project_fingerprint_idx").on(t.projectId, t.fingerprint),
    index("issues_project_last_seen_idx").on(t.projectId, t.lastSeen),
    // Open-issue count in the header on every page.
    index("issues_project_status_idx").on(t.projectId, t.status),
  ],
);

/** Which traces an issue was seen in (one row per trace, so rescans don't double count). */
export const issueTraces = pgTable(
  "issue_traces",
  {
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    traceId: text("trace_id").notNull(),
    spanId: text("span_id").notNull(),
    seenAt: timestamp("seen_at", tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.issueId, t.traceId] }),
    index("issue_traces_seen_idx").on(t.issueId, t.seenAt),
  ],
);

/** "Why did this fail?" results, one per trace (latest request wins). */
export const traceExplanations = pgTable(
  "trace_explanations",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    traceId: text("trace_id").notNull(),
    status: text("status").notNull().$type<"pending" | "done" | "error">(),
    /** Explanation (see packages/evals explain.ts) when done. */
    result: jsonb("result"),
    error: text("error"),
    model: text("model"),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8 }),
    requestId: text("request_id").notNull(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.traceId] })],
);

/** Per-project model prices (USD per 1M tokens): any model, or overrides of the built-in table. */
export const modelPrices = pgTable(
  "model_prices",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Lowercase model id as the SDK reports it (e.g. "gemini-3.1-pro"). */
    model: text("model").notNull(),
    input: numeric("input", { precision: 12, scale: 6 }).notNull(),
    output: numeric("output", { precision: 12, scale: 6 }).notNull(),
    cacheRead: numeric("cache_read", { precision: 12, scale: 6 }).notNull(),
    cacheWrite: numeric("cache_write", { precision: 12, scale: 6 }).notNull(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.model] })],
);

/**
 * One row per span. start and end events are merged into the same row (upsert),
 * so most columns are nullable: an end event can arrive before its start event.
 * Moves to ClickHouse in week 3 behind the same SpanStore interface.
 */
export const spans = pgTable(
  "spans",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    traceId: text("trace_id").notNull(),
    parentId: text("parent_id"),
    name: text("name"),
    type: text("type").$type<SpanType>(),
    status: text("status").$type<SpanStatus>(),
    errorMessage: text("error_message"),
    startTime: timestamp("start_time", tz),
    endTime: timestamp("end_time", tz),
    input: jsonb("input"),
    output: jsonb("output"),
    model: text("model"),
    provider: text("provider"),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8 }),
    sessionId: text("session_id"),
    userId: text("user_id"),
    tags: text("tags").array(),
    attributes: jsonb("attributes").$type<Record<string, string>>(),
    /** Skill / sub-agent / MCP server / tool this span is, as `kind:name` (see components.ts). */
    component: text("component"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.id] }),
    // Tools page: component spans in a time window.
    index("spans_component_idx")
      .on(t.projectId, t.startTime)
      .where(sql`${t.component} is not null`),
    index("spans_trace_idx").on(t.projectId, t.traceId),
    // Trace list = root spans, newest first.
    index("spans_roots_recent_idx")
      .on(t.projectId, t.startTime.desc())
      .where(sql`${t.parentId} is null`),
  ],
);

export type SpanRow = typeof spans.$inferSelect;
export type SpanInsert = typeof spans.$inferInsert;

// ── Auth (Better Auth) ────────────────────────────────────────────────
// Property names are what Better Auth expects; column names stay snake_case.
// IDs are strings generated by Better Auth.

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", tz),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", tz),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/** Who belongs to which organization. */
export const memberships = pgTable(
  "memberships",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "member">().notNull().default("owner"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index("memberships_user_idx").on(t.userId)],
);

/** Map Better Auth model names to our tables. */
export const authSchema = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
};

/** Online scoring: judge a sample of finished production runs automatically. */
export const scoreRules = pgTable(
  "score_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Root span name to match; null = every agent. */
    agent: text("agent"),
    /** 0–1 share of matching runs to score. */
    sampleRate: doublePrecision("sample_rate").notNull(),
    rubric: text("rubric").notNull(),
    /** Cheap first-pass judge. */
    model: text("model").notNull(),
    /** Re-judge with the large model when the cheap judge is unsure (score 3/5). */
    escalate: boolean("escalate").notNull().default(true),
    /** Hard cap on judge spend per calendar month (UTC). */
    monthlyBudgetUsd: doublePrecision("monthly_budget_usd").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [index("score_rules_project_idx").on(t.projectId)],
);

/** One judge result per (rule, trace). */
export const onlineScores = pgTable(
  "online_scores",
  {
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => scoreRules.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull(),
    traceId: text("trace_id").notNull(),
    /** 0–1. */
    score: doublePrecision("score").notNull(),
    reason: text("reason"),
    /** Which step decided it: "rule" (no LLM), the cheap model, or the escalation model. */
    judgedBy: text("judged_by").notNull(),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.ruleId, t.traceId] }),
    index("online_scores_trace_idx").on(t.projectId, t.traceId),
    index("online_scores_rule_time_idx").on(t.ruleId, t.createdAt),
  ],
);

/** Batch replay: one edit (e.g. a new system prompt) replayed over many runs. */
export const replayBatches = pgTable(
  "replay_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Where the runs came from: "prompt:<version>" or "issue:<id>". */
    source: text("source").notNull(),
    edits: jsonb("edits").notNull().$type<{ system?: string; model?: string }>(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [index("replay_batches_project_idx").on(t.projectId, t.createdAt)],
);

export const replayBatchItems = pgTable(
  "replay_batch_items",
  {
    batchId: uuid("batch_id")
      .notNull()
      .references(() => replayBatches.id, { onDelete: "cascade" }),
    originalTraceId: text("original_trace_id").notNull(),
    spanId: text("span_id").notNull(),
    replayTraceId: text("replay_trace_id").notNull(),
    /** Set once the replay finished (null = still running). */
    verdict: text("verdict"),
    detail: text("detail"),
  },
  (t) => [primaryKey({ columns: [t.batchId, t.replayTraceId] })],
);

/** Review queue: runs waiting for a human verdict (one queue per project). */
export const reviewItems = pgTable(
  "review_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    traceId: text("trace_id").notNull(),
    /** Why it's in the queue: "manual", "failed", "low score", "sample". */
    reason: text("reason").notNull(),
    status: text("status").notNull().default("pending").$type<"pending" | "done">(),
    verdict: text("verdict").$type<"good" | "bad">(),
    note: text("note"),
    /** Reviewer display name. */
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", tz),
    /** Queue order; "skip" moves an item to the back by bumping it. */
    queuedAt: timestamp("queued_at", tz).notNull().defaultNow(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("review_items_project_trace_idx").on(t.projectId, t.traceId),
    index("review_items_queue_idx").on(t.projectId, t.status, t.queuedAt),
  ],
);

/** End-user feedback (thumbs / score + comment) on a trace; one row per trace and end user. */
export const feedback = pgTable(
  "feedback",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    traceId: text("trace_id").notNull(),
    /** End user's id, "" when anonymous (so the primary key works). */
    endUserId: text("end_user_id").notNull().default(""),
    /** 0–1; thumbs up = 1, down = 0. */
    value: doublePrecision("value").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.traceId, t.endUserId] }),
    index("feedback_project_created_idx").on(t.projectId, t.createdAt),
  ],
);

/**
 * A proven fix: a batch replay of an issue's runs that fixed some and broke none, shipped
 * for someone (or Claude Code, via MCP) to apply in the repo. See fixes.ts.
 */
export const fixes = pgTable(
  "fixes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => issues.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").references(() => replayBatches.id, { onDelete: "set null" }),
    datasetId: uuid("dataset_id").references(() => datasets.id, { onDelete: "set null" }),
    /** The change: new system prompt and/or model. */
    edits: jsonb("edits").notNull().$type<{ system?: string; model?: string }>(),
    /** What it replaced (from the replayed step), for the diff. */
    before: jsonb("before").notNull().$type<{ system?: string; model?: string }>(),
    /** Where the prompt lives, if known (prompt version attribute of the replayed step). */
    promptVersion: text("prompt_version"),
    fixed: integer("fixed").notNull(),
    broke: integer("broke").notNull(),
    total: integer("total").notNull(),
    status: text("status")
      .notNull()
      .default("proposed")
      .$type<"proposed" | "applied" | "dismissed">(),
    /** PR link or note when applied. */
    note: text("note"),
    appliedAt: timestamp("applied_at", tz),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  },
  (t) => [
    index("fixes_project_created_idx").on(t.projectId, t.createdAt),
    index("fixes_issue_idx").on(t.issueId),
    uniqueIndex("fixes_batch_idx").on(t.batchId),
  ],
);
