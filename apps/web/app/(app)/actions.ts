"use server";

import { randomUUID } from "node:crypto";
import {
  ALERT_METRICS,
  type AlertMetric,
  addDatasetItems,
  alertMessage,
  alertUrl,
  createAlertRule,
  createApiKey,
  createDataset,
  createFix,
  createProject,
  createReplayBatch,
  createScoreRule,
  deleteAlertRule,
  deleteDataset,
  deleteDatasetItem,
  deleteExperiment,
  deleteModelPrice,
  deleteProviderKey,
  deleteScoreRule,
  deliverAlert,
  enqueueReviews,
  type FixStatus,
  getAlertRule,
  getDatasetByName,
  getDatasetItem,
  getExplanation,
  getFix,
  getIssue,
  getReplayBatch,
  getReview,
  isUniqueViolation,
  KEY_REVOKED_CHANNEL,
  listDatasets,
  listIssueTraces,
  PROMPT_VERSION_ATTR,
  proposeFix,
  purgeTraces,
  RETENTION_CHOICES,
  recordAlert,
  requestExplanation,
  revokeApiKey,
  setAlertRuleEnabled,
  setFixStatus,
  setIssueStatus,
  setModelPrice,
  setProjectRedactPii,
  setProjectRetention,
  setProviderKey,
  setScoreRuleEnabled,
  skipReview,
  submitReview,
  updateDatasetItem,
} from "@agentscope/db";
import type { Explanation } from "@agentscope/evals";
import { cannotReplay } from "@agentscope/replay";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ENV_COOKIE, parseEnv } from "@/lib/env";
import { parseJsonl } from "@/lib/evals";
import { systemText } from "@/lib/prompts";
import { MAX_BATCH, pickRuns } from "@/lib/replay-batches";
import { pickForReview, REVIEW_SOURCES, type ReviewSource, rootRun } from "@/lib/reviews";
import { db, explainQueue, redis, replayQueue, store } from "@/lib/server";
import { getContext, PROJECT_COOKIE } from "@/lib/session";
import {
  messageText,
  parseSessionOrder,
  parseSessionView,
  SESSION_ORDER_COOKIE,
  SESSION_VIEW_COOKIE,
} from "@/lib/sessions";

// Every action re-checks the session and only touches the user's current project.

async function context() {
  const ctx = await getContext();
  if (!ctx) throw new Error("You're signed out. Sign in again.");
  return ctx;
}

async function selectProject(projectId: string) {
  (await cookies()).set(PROJECT_COOKIE, projectId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/** Sidebar "Sign out": a plain form, so the shell ships no auth client. */
export async function signOutAction() {
  await auth.api.signOut({ headers: await headers() }).catch(() => null);
  redirect("/login");
}

/** Production / Evals / All switch in the sidebar (a UI preference; setting it refreshes the page). */
export async function setEnvAction(form: FormData) {
  await context();
  (await cookies()).set(ENV_COOKIE, parseEnv(String(form.get("env"))), {
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/** Session page: Chat/List view and turn order (cookies, so the server renders them). */
export async function setSessionPrefAction(form: FormData) {
  await context();
  const jar = await cookies();
  const opts = { sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 365 };
  const view = form.get("view");
  if (view != null) jar.set(SESSION_VIEW_COOKIE, parseSessionView(view), opts);
  const order = form.get("order");
  if (order != null) jar.set(SESSION_ORDER_COOKIE, parseSessionOrder(order), opts);
}

export type CreateKeyResult =
  | { ok: true; key: string; name: string; scope: "ingest" | "read" | "feedback" }
  | { ok: false; error: string };

export async function createKeyAction(
  name: string,
  scope: "ingest" | "read" | "feedback" = "ingest",
): Promise<CreateKeyResult> {
  const ctx = await context();
  const clean = name.trim().slice(0, 64) || "Untitled key";
  const s = scope === "read" || scope === "feedback" ? scope : "ingest";
  const { key } = await createApiKey(db, ctx.project.projectId, clean, s);
  revalidatePath("/settings");
  return { ok: true, key, name: clean, scope: s };
}

export async function revokeKeyAction(keyId: string): Promise<{ ok: boolean }> {
  const ctx = await context();
  const ok = await revokeApiKey(db, ctx.project.projectId, keyId);
  // Tell ingest to drop its cached copy now (it re-checks within 60 s anyway).
  if (ok)
    await redis()
      .publish(KEY_REVOKED_CHANNEL, keyId)
      .catch((err) => console.warn("revocation publish failed", err));
  revalidatePath("/settings");
  return { ok };
}

export async function switchProjectAction(projectId: string): Promise<{ ok: boolean }> {
  const ctx = await context();
  if (!ctx.projects.some((p) => p.projectId === projectId)) return { ok: false };
  await selectProject(projectId);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function createProjectAction(
  name: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await context();
  if (!name.trim()) return { ok: false, error: "Give the project a name." };
  const project = await createProject(db, ctx.project.orgId, name);
  await selectProject(project.id);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function saveProviderKeyAction(input: {
  apiKey: string;
  baseUrl?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await context();
  try {
    await setProviderKey(db, ctx.project.projectId, { provider: "anthropic", ...input });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save the key." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function removeProviderKeyAction(): Promise<{ ok: boolean }> {
  const ctx = await context();
  await deleteProviderKey(db, ctx.project.projectId, "anthropic");
  revalidatePath("/settings");
  return { ok: true };
}

export type ReplayEditsInput = { system?: string; model?: string; maxTokens?: number };

/** Queues "replay from this step". The worker writes the result as a new trace. */
export async function startReplayAction(
  traceId: string,
  spanId: string,
  edits: ReplayEditsInput,
): Promise<{ ok: true; replayTraceId: string } | { ok: false; error: string }> {
  const ctx = await context();
  const span = await store.getSpan(ctx.project.projectId, traceId, spanId);
  if (span?.type !== "llm") return { ok: false, error: "That step isn't an LLM call." };
  const why = cannotReplay(span.input);
  if (why) return { ok: false, error: why };
  const clean: ReplayEditsInput = {};
  if (typeof edits.system === "string") clean.system = edits.system.slice(0, 200_000);
  if (edits.model?.trim()) clean.model = edits.model.trim().slice(0, 128);
  if (edits.maxTokens && Number.isInteger(edits.maxTokens) && edits.maxTokens > 0)
    clean.maxTokens = Math.min(edits.maxTokens, 128_000);
  const replayTraceId = `replay-${randomUUID()}`;
  try {
    await replayQueue().enqueue({
      projectId: ctx.project.projectId,
      traceId,
      spanId,
      edits: clean,
      replayTraceId,
    });
  } catch {
    return { ok: false, error: "Couldn't queue the replay (is Redis running?)." };
  }
  return { ok: true, replayTraceId };
}

// ── Datasets & experiments (week 5) ─────────────────────────────────────────

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const MAX_JSON_CHARS = 256_000;
const tooBig = (...vals: unknown[]) =>
  vals.some((v) => v !== undefined && JSON.stringify(v).length > MAX_JSON_CHARS);

function cleanName(name: string) {
  return name.trim().replace(/\s+/g, " ").slice(0, 100);
}

export async function createDatasetAction(
  name: string,
  description?: string,
): Promise<ActionResult<{ id: string }>> {
  const ctx = await context();
  const clean = cleanName(name);
  if (!clean) return { ok: false, error: "Give the dataset a name." };
  try {
    const d = await createDataset(db, ctx.project.projectId, clean, description?.trim() || null);
    revalidatePath("/datasets");
    return { ok: true, id: d.id };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: `"${clean}" already exists.` };
    throw err;
  }
}

export async function deleteDatasetAction(id: string): Promise<{ ok: boolean }> {
  const ctx = await context();
  const ok = await deleteDataset(db, ctx.project.projectId, id);
  revalidatePath("/datasets");
  return { ok };
}

/** For the "Add to dataset" dialog. */
export async function listDatasetsAction(): Promise<{ id: string; name: string; items: number }[]> {
  const ctx = await context();
  return (await listDatasets(db, ctx.project.projectId)).map((d) => ({
    id: d.id,
    name: d.name,
    items: d.items,
  }));
}

export async function addDatasetItemAction(
  datasetId: string,
  item: { input: unknown; expected?: unknown },
): Promise<ActionResult> {
  const ctx = await context();
  if (item.input === undefined) return { ok: false, error: "Input is required." };
  if (tooBig(item.input, item.expected)) return { ok: false, error: "That item is too large." };
  const n = await addDatasetItems(db, ctx.project.projectId, datasetId, [item]);
  if (!n) return { ok: false, error: "Dataset not found." };
  revalidatePath(`/datasets/${datasetId}`);
  return { ok: true };
}

export async function updateDatasetItemAction(
  datasetId: string,
  itemId: string,
  item: { input: unknown; expected?: unknown },
): Promise<ActionResult> {
  const ctx = await context();
  if (item.input === undefined) return { ok: false, error: "Input is required." };
  if (tooBig(item.input, item.expected)) return { ok: false, error: "That item is too large." };
  const ok = await updateDatasetItem(db, ctx.project.projectId, itemId, {
    input: item.input,
    expected: item.expected ?? null,
  });
  revalidatePath(`/datasets/${datasetId}`);
  return ok ? { ok: true } : { ok: false, error: "Item not found." };
}

/** Full item for the edit dialog (rows only carry previews). */
export async function getDatasetItemAction(itemId: string) {
  const ctx = await context();
  const it = await getDatasetItem(db, ctx.project.projectId, itemId);
  return it ? { id: it.id, input: it.input, expected: it.expected } : null;
}

export async function deleteDatasetItemAction(datasetId: string, itemId: string) {
  const ctx = await context();
  const ok = await deleteDatasetItem(db, ctx.project.projectId, itemId);
  revalidatePath(`/datasets/${datasetId}`);
  return { ok };
}

export async function importJsonlAction(
  datasetId: string,
  text: string,
): Promise<ActionResult<{ added: number; errors: string[] }>> {
  const ctx = await context();
  if (text.length > 20_000_000) return { ok: false, error: "File is over 20 MB." };
  const { items, errors } = parseJsonl(text);
  if (items.length === 0)
    return { ok: false, error: errors[0] ?? 'No items found. Each line needs {"input": …}.' };
  const added = await addDatasetItems(db, ctx.project.projectId, datasetId, items);
  if (!added) return { ok: false, error: "Dataset not found." };
  revalidatePath(`/datasets/${datasetId}`);
  return { ok: true, added, errors: errors.slice(0, 20) };
}

/** "Add to dataset" from a span: into an existing dataset, or a new one by name. */
export async function addSpanToDatasetAction(o: {
  traceId: string;
  spanId: string;
  datasetId?: string;
  newDatasetName?: string;
  input: unknown;
  expected?: unknown;
}): Promise<ActionResult<{ datasetId: string; datasetName: string }>> {
  const ctx = await context();
  const pid = ctx.project.projectId;
  if (o.input === undefined) return { ok: false, error: "Input is required." };
  if (tooBig(o.input, o.expected)) return { ok: false, error: "That item is too large." };
  // Only spans of this project can be added.
  if (!(await store.getSpan(pid, o.traceId, o.spanId)))
    return { ok: false, error: "Span not found." };

  let datasetId = o.datasetId;
  let datasetName = "";
  if (!datasetId) {
    const name = cleanName(o.newDatasetName ?? "");
    if (!name) return { ok: false, error: "Pick a dataset or name a new one." };
    const existing = await getDatasetByName(db, pid, name);
    datasetId = existing?.id ?? (await createDataset(db, pid, name)).id;
    datasetName = name;
  }
  const n = await addDatasetItems(db, pid, datasetId, [
    { input: o.input, expected: o.expected, sourceTraceId: o.traceId, sourceSpanId: o.spanId },
  ]);
  if (!n) return { ok: false, error: "Dataset not found." };
  if (!datasetName)
    datasetName = (await listDatasets(db, pid)).find((d) => d.id === datasetId)?.name ?? "";
  revalidatePath("/datasets");
  return { ok: true, datasetId, datasetName };
}

export async function deleteExperimentAction(id: string): Promise<{ ok: boolean }> {
  const ctx = await context();
  const ok = await deleteExperiment(db, ctx.project.projectId, id);
  revalidatePath("/experiments");
  return { ok };
}

// ── Review queue ────────────────────────────────────────────────────────────

/** Trace page "Review later". */
export async function queueReviewAction(traceId: string): Promise<ActionResult> {
  const ctx = await context();
  const pid = ctx.project.projectId;
  if ((await store.getTraceSpans(pid, traceId)).length === 0)
    return { ok: false, error: "Run not found." };
  await enqueueReviews(db, pid, [{ traceId, reason: "manual" }]);
  revalidatePath("/review");
  return { ok: true };
}

/** Review page: add runs from a source (failed / low score / random sample). */
export async function fillReviewQueueAction(
  source: string,
  n: number,
): Promise<ActionResult<{ added: number }>> {
  const ctx = await context();
  if (!(source in REVIEW_SOURCES)) return { ok: false, error: "Unknown source." };
  const s = source as ReviewSource;
  const ids = await pickForReview(ctx.project.projectId, s, n);
  const reason = s === "low" ? "low score" : s === "thumbs_down" ? "thumbs down" : s;
  const added = await enqueueReviews(
    db,
    ctx.project.projectId,
    ids.map((traceId) => ({ traceId, reason })),
  );
  revalidatePath("/review");
  return { ok: true, added };
}

/**
 * A verdict; optionally adds the run to a dataset. "Good" stores its output as the expected
 * answer; "bad" stores the reviewer's note (the correct answer) as expected, if given.
 */
export async function submitReviewAction(o: {
  id: string;
  verdict: "good" | "bad";
  note?: string;
  datasetId?: string;
}): Promise<ActionResult> {
  const ctx = await context();
  const pid = ctx.project.projectId;
  if (o.verdict !== "good" && o.verdict !== "bad") return { ok: false, error: "Bad verdict." };
  const item = await getReview(db, pid, o.id);
  if (!item) return { ok: false, error: "Review item not found." };
  if (o.datasetId) {
    const run = await rootRun(pid, item.traceId);
    if (!run || run.root.input === undefined || run.root.input === null)
      return { ok: false, error: "This run has no input to add to a dataset." };
    const note = o.note?.trim();
    // A good run's answer becomes the expected output (a child step's text when the root has none).
    const answer =
      run.root.output ?? (run.answer == null ? undefined : messageText(run.answer) || run.answer);
    const expected = o.verdict === "good" ? answer : note || undefined;
    if (tooBig(run.root.input, expected)) return { ok: false, error: "That run is too large." };
    const n = await addDatasetItems(db, pid, o.datasetId, [
      { input: run.root.input, expected, sourceTraceId: item.traceId, sourceSpanId: run.root.id },
    ]);
    if (!n) return { ok: false, error: "Dataset not found." };
  }
  await submitReview(db, pid, o.id, { verdict: o.verdict, note: o.note, reviewer: ctx.user.name });
  revalidatePath("/review");
  return { ok: true };
}

export async function skipReviewAction(id: string): Promise<{ ok: boolean }> {
  const ctx = await context();
  const ok = await skipReview(db, ctx.project.projectId, id);
  revalidatePath("/review");
  return { ok };
}

// ── Privacy ─────────────────────────────────────────────────────────────────

/** Settings → Privacy form: turns server-side PII masking on/off for the selected project. */
export async function setRedactPiiAction(form: FormData): Promise<void> {
  const ctx = await context();
  await setProjectRedactPii(db, ctx.project.projectId, form.get("on") === "1");
  revalidatePath("/settings");
}

/** Settings → Privacy: keep traces N days (empty = forever). The worker deletes hourly. */
export async function setRetentionAction(form: FormData): Promise<void> {
  const ctx = await context();
  const raw = String(form.get("days") ?? "");
  const days = raw === "" ? null : Number(raw);
  if (days !== null && !(RETENTION_CHOICES as readonly number[]).includes(days)) return;
  await setProjectRetention(db, ctx.project.projectId, days);
  revalidatePath("/settings");
}

/** Settings → Privacy: GDPR erasure of every trace with this user id (and data derived from it). */
export async function deleteUserDataAction(form: FormData): Promise<void> {
  const ctx = await context();
  const userId = String(form.get("userId") ?? "").trim();
  if (!userId || userId.length > 256 || form.get("confirm") !== "on")
    redirect("/settings?tab=privacy");
  const n = await purgeTraces(db, store, ctx.project.projectId, { userId });
  redirect(`/settings?tab=privacy&erased=${n}`);
}

// ── Alerts (week 7) ─────────────────────────────────────────────────────────

export async function createAlertRuleAction(input: {
  name: string;
  metric: string;
  threshold: number;
  windowMinutes: number;
  channel: string;
  url: string;
}): Promise<ActionResult> {
  const ctx = await context();
  if (!(input.metric in ALERT_METRICS)) return { ok: false, error: "Unknown metric." };
  if (input.channel !== "slack" && input.channel !== "webhook")
    return { ok: false, error: "Unknown channel." };
  try {
    await createAlertRule(db, ctx.project.projectId, {
      name: input.name,
      metric: input.metric as AlertMetric,
      threshold: input.threshold,
      windowMinutes: input.windowMinutes,
      channel: input.channel,
      url: input.url,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save the rule." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function toggleAlertRuleAction(id: string, enabled: boolean) {
  const ctx = await context();
  const ok = await setAlertRuleEnabled(db, ctx.project.projectId, id, enabled);
  revalidatePath("/settings");
  return { ok };
}

export async function deleteAlertRuleAction(id: string) {
  const ctx = await context();
  const ok = await deleteAlertRule(db, ctx.project.projectId, id);
  revalidatePath("/settings");
  return { ok };
}

/** Sends a test message to the rule's channel so users can check the webhook. */
export async function testAlertRuleAction(id: string): Promise<ActionResult> {
  const ctx = await context();
  const rule = await getAlertRule(db, ctx.project.projectId, id);
  if (!rule) return { ok: false, error: "Rule not found." };
  const message = alertMessage({
    rule,
    kind: "test",
    value: null,
    project: ctx.project.projectName,
  });
  const delivered = await deliverAlert(rule.channel, alertUrl(rule), {
    text: message,
    rule: rule.name,
    metric: rule.metric,
    value: null,
    kind: "test",
  });
  await recordAlert(db, rule, { kind: "test", value: null, message, delivered, now: new Date() });
  revalidatePath("/settings");
  return delivered
    ? { ok: true }
    : { ok: false, error: "The webhook didn't accept it (check the URL)." };
}

export async function setIssueStatusAction(
  ids: string[],
  status: "open" | "resolved" | "ignored",
): Promise<{ ok: boolean; changed: number }> {
  const ctx = await context();
  if (!["open", "resolved", "ignored"].includes(status)) return { ok: false, changed: 0 };
  const changed = await setIssueStatus(db, ctx.project.projectId, ids.slice(0, 500), status);
  revalidatePath("/issues");
  return { ok: true, changed };
}

export type ExplanationView =
  | { status: "none" }
  | { status: "pending" }
  | { status: "error"; error: string }
  | { status: "done"; result: Explanation; model: string | null; costUsd: number | null };

function explanationView(row: Awaited<ReturnType<typeof getExplanation>>): ExplanationView {
  if (!row) return { status: "none" };
  if (row.status === "pending") {
    // A worker that died mid-job leaves it pending forever; let the user retry.
    if (Date.now() - row.updatedAt.getTime() > 3 * 60_000)
      return { status: "error", error: "Timed out. Try again." };
    return { status: "pending" };
  }
  if (row.status === "error") return { status: "error", error: row.error ?? "Failed." };
  return {
    status: "done",
    result: row.result as Explanation,
    model: row.model,
    costUsd: row.costUsd === null ? null : Number(row.costUsd),
  };
}

export async function getExplanationAction(traceId: string): Promise<ExplanationView> {
  const ctx = await context();
  return explanationView(await getExplanation(db, ctx.project.projectId, traceId));
}

/** Queues "why did this fail?" for a trace (a fresh answer when `again`). */
export async function explainTraceAction(traceId: string, again = false): Promise<ExplanationView> {
  const ctx = await context();
  const projectId = ctx.project.projectId;
  const current = explanationView(await getExplanation(db, projectId, traceId));
  if (!again && (current.status === "done" || current.status === "pending")) return current;
  const spans = await store.getTraceSpans(projectId, traceId);
  if (spans.length === 0) return { status: "error", error: "Trace not found." };
  const requestId = randomUUID();
  await requestExplanation(db, projectId, traceId, requestId);
  try {
    await explainQueue().enqueue({ projectId, traceId, requestId });
  } catch {
    return { status: "error", error: "Couldn't queue it (is Redis running?)." };
  }
  return { status: "pending" };
}

export async function setModelPriceAction(input: {
  model: string;
  input: number;
  output: number;
  cacheRead?: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await context();
  try {
    await setModelPrice(db, ctx.project.projectId, input);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save the price." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function deleteModelPriceAction(model: string): Promise<{ ok: boolean }> {
  const ctx = await context();
  const ok = await deleteModelPrice(db, ctx.project.projectId, model);
  revalidatePath("/settings");
  return { ok };
}

export async function createScoreRuleAction(input: {
  name: string;
  agent: string | null;
  samplePercent: number;
  rubric: string;
  monthlyBudgetUsd: number;
  escalate: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await context();
  try {
    await createScoreRule(db, ctx.project.projectId, {
      name: input.name,
      agent: input.agent,
      sampleRate: input.samplePercent / 100,
      rubric: input.rubric,
      monthlyBudgetUsd: input.monthlyBudgetUsd,
      escalate: input.escalate,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save the rule." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function setScoreRuleEnabledAction(id: string, enabled: boolean) {
  const ctx = await context();
  await setScoreRuleEnabled(db, ctx.project.projectId, id, enabled);
  revalidatePath("/settings");
}

export async function deleteScoreRuleAction(id: string) {
  const ctx = await context();
  await deleteScoreRule(db, ctx.project.projectId, id);
  revalidatePath("/settings");
}

/** Creates a batch over `source`'s runs with `edits`, enqueues every replay, opens it. */
async function startBatch(
  pid: string,
  source: string,
  edits: { system?: string; model?: string },
  n: number,
  name: string,
): Promise<never> {
  const picked = await pickRuns(pid, source, Number.isFinite(n) ? n : 20);
  if (!picked || picked.runs.length === 0) redirect("/replays?error=no-runs");
  const items = picked.runs.map((r) => ({
    originalTraceId: r.traceId,
    spanId: r.spanId,
    replayTraceId: `replay-${randomUUID()}`,
  }));
  const batch = await createReplayBatch(db, pid, {
    name: name || `New prompt on ${picked.label}`,
    source,
    edits,
    items,
  });
  const q = replayQueue();
  await Promise.all(
    items.map((i) =>
      q.enqueue({
        projectId: pid,
        traceId: i.originalTraceId,
        spanId: i.spanId,
        edits,
        replayTraceId: i.replayTraceId,
      }),
    ),
  );
  redirect(`/replays/${batch.id}`);
}

/** Batch replay (form action): replays up to 50 runs with one edit, then opens the batch. */
export async function startBatchReplayAction(form: FormData) {
  const ctx = await context();
  const system = String(form.get("system") ?? "").slice(0, 200_000);
  const model = String(form.get("model") ?? "")
    .trim()
    .slice(0, 128);
  const edits: { system?: string; model?: string } = {};
  if (system) edits.system = system;
  if (model) edits.model = model;
  if (!edits.system && !edits.model) redirect("/replays?error=no-edit");
  await startBatch(
    ctx.project.projectId,
    String(form.get("source") ?? ""),
    edits,
    Number(form.get("n") ?? 20),
    String(form.get("name") ?? "").trim(),
  );
}

/**
 * "Test this fix" on an issue: replays the issue's runs with the fix that "Why did this
 * fail?" suggested for its latest run. The edit is read here, never from the form.
 */
export async function testSuggestedFixAction(form: FormData) {
  const ctx = await context();
  const pid = ctx.project.projectId;
  const issueId = String(form.get("issueId") ?? "");
  const issue = await getIssue(db, pid, issueId);
  // The latest run, as the issue page shows it (its explanation holds the fix).
  const [latest] = issue ? await listIssueTraces(db, issue.id, 1) : [];
  if (!issue || !latest) redirect(`/issues/${issueId}`);
  const row = await getExplanation(db, pid, latest.traceId);
  const fix = row?.status === "done" ? (row.result as Explanation | null)?.fix : undefined;
  const edits: { system?: string; model?: string } = {};
  if (fix?.system) edits.system = fix.system;
  if (fix?.model) edits.model = fix.model;
  if (!edits.system && !edits.model) redirect(`/replays/new?issue=${issue.id}`);
  await startBatch(
    pid,
    `issue:${issue.id}`,
    edits,
    Number(form.get("n") ?? 20),
    `Suggested fix: ${fix?.description ?? issue.title}`.slice(0, 200),
  );
}

/**
 * "Ship this fix" on a batch that fixed runs of an issue and broke none: saves the fixed
 * runs as a regression dataset (input → the fixed answer) and records the fix for the code.
 */
export async function shipFixAction(form: FormData) {
  const ctx = await context();
  const pid = ctx.project.projectId;
  const batch = await getReplayBatch(db, pid, String(form.get("batchId") ?? ""));
  if (!batch?.source.startsWith("issue:")) redirect("/replays");
  const issue = await getIssue(db, pid, batch.source.slice("issue:".length));
  if (!issue) redirect(`/replays/${batch.id}`);
  const count = (v: string) => batch.items.filter((i) => i.verdict === v).length;
  const fixed = batch.items.filter((i) => i.verdict === "fixed");
  const verdict = proposeFix({
    fixed: fixed.length,
    broke: count("broke"),
    pending: batch.items.filter((i) => !i.verdict).length,
  });
  if (!verdict.ok) redirect(`/replays/${batch.id}`);

  // What the fix replaced: the replayed step of the first run.
  const first = batch.items[0];
  const step = first ? await store.getSpan(pid, first.originalTraceId, first.spanId) : null;
  const rawModel = (step?.input as { model?: unknown } | undefined)?.model;
  const before = {
    system: systemText(step?.input),
    ...(typeof rawModel === "string" ? { model: rawModel } : {}),
  };
  const version = step?.attributes?.[PROMPT_VERSION_ATTR];

  // Regression tests: each fixed run's input, expecting the fixed replay's answer.
  const items = (
    await Promise.all(
      fixed.slice(0, MAX_BATCH).map(async (it) => {
        const [orig, replay] = await Promise.all([
          store.getTrace(pid, it.originalTraceId),
          store.getSpan(pid, it.replayTraceId, `${it.replayTraceId}-root`),
        ]);
        const root = orig.find((s) => !s.parentId);
        if (root?.input === undefined || root.input === null) return null;
        const out = (replay?.output ?? {}) as { output?: unknown };
        return {
          input: root.input,
          expected: typeof out.output === "string" ? out.output : undefined,
          sourceTraceId: it.originalTraceId,
          sourceSpanId: root.id,
        };
      }),
    )
  ).filter((x) => x !== null);
  let datasetId: string | null = null;
  if (items.length) {
    const name = `issue-${issue.id.slice(0, 8)}-regressions`;
    datasetId =
      (await getDatasetByName(db, pid, name))?.id ?? (await createDataset(db, pid, name)).id;
    await addDatasetItems(db, pid, datasetId, items);
  }

  await createFix(db, pid, {
    issueId: issue.id,
    batchId: batch.id,
    datasetId,
    edits: batch.edits,
    before,
    promptVersion: typeof version === "string" ? version : null,
    fixed: fixed.length,
    broke: count("broke"),
    total: batch.items.length,
  });
  revalidatePath("/datasets");
  redirect(`/issues/${issue.id}#fixes`);
}

/** Fix status from the dashboard. Applying one resolves its issue, so a new run reopens it. */
export async function setFixStatusAction(form: FormData) {
  const ctx = await context();
  const pid = ctx.project.projectId;
  const id = String(form.get("id") ?? "");
  const status = String(form.get("status") ?? "");
  if (!["proposed", "applied", "dismissed"].includes(status)) return;
  const note = form.get("note");
  const ok = await setFixStatus(
    db,
    pid,
    id,
    status as FixStatus,
    typeof note === "string" ? note : undefined,
  );
  const fix = ok ? await getFix(db, pid, id) : null;
  if (fix && status === "applied") await setIssueStatus(db, pid, [fix.issueId], "resolved");
  revalidatePath("/issues", "layout");
  revalidatePath("/replays", "layout");
}
