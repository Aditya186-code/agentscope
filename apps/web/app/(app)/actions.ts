"use server";

import { createApiKey, createProject, KEY_REVOKED_CHANNEL, revokeApiKey } from "@agentscope/db";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db, redis } from "@/lib/server";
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
