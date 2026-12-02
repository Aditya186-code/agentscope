"use server";

import { randomUUID } from "node:crypto";
import {
  createApiKey,
  createProject,
  deleteProviderKey,
  KEY_REVOKED_CHANNEL,
  revokeApiKey,
  setProviderKey,
} from "@agentscope/db";
import { cannotReplay } from "@agentscope/replay";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db, redis, replayQueue, store } from "@/lib/server";
import { getContext, PROJECT_COOKIE } from "@/lib/session";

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

export type CreateKeyResult =
  | { ok: true; key: string; name: string }
  | { ok: false; error: string };

export async function createKeyAction(name: string): Promise<CreateKeyResult> {
  const ctx = await context();
  const clean = name.trim().slice(0, 64) || "Untitled key";
  const { key } = await createApiKey(db, ctx.project.projectId, clean);
  revalidatePath("/settings");
  return { ok: true, key, name: clean };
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
