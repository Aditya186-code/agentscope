import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { providerKeys } from "./schema.ts";

export type Provider = "anthropic";

/**
 * 32-byte key for encrypting provider keys at rest. Uses AGENTSCOPE_ENCRYPTION_KEY
 * (base64, 32 bytes) when set; otherwise derives one from BETTER_AUTH_SECRET with
 * HKDF so local installs work without another secret. Changing either value makes
 * stored provider keys unreadable (re-enter them in Settings).
 */
export function encryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (env.AGENTSCOPE_ENCRYPTION_KEY) {
    const key = Buffer.from(env.AGENTSCOPE_ENCRYPTION_KEY, "base64");
    if (key.length !== 32) throw new Error("AGENTSCOPE_ENCRYPTION_KEY must be 32 bytes, base64");
    return key;
  }
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Set AGENTSCOPE_ENCRYPTION_KEY or BETTER_AUTH_SECRET");
  return Buffer.from(hkdfSync("sha256", secret, "agentscope", "provider-keys:v1", 32));
}

/** AES-256-GCM. Format: "v1.<iv>.<tag>.<ciphertext>" (base64url parts). */
export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function decryptSecret(sealed: string, key: Buffer): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("unknown secret format");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/** Rejects base URLs that could point the worker at internal services. */
export function validateBaseUrl(url: string | null | undefined, env = process.env): string | null {
  if (!url?.trim()) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error("Base URL must be a full URL, e.g. https://gateway.example.com");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol === "https:" || (u.protocol === "http:" && local && env.NODE_ENV !== "production"))
    return u.toString().replace(/\/$/, "");
  throw new Error("Base URL must use https (http://localhost is allowed in development)");
}

export interface ProviderKeySummary {
  provider: Provider;
  last4: string;
  baseUrl: string | null;
  updatedAt: Date;
}

/** Creates or replaces the project's key for a provider. */
export async function setProviderKey(
  db: Db,
  projectId: string,
  input: { provider: Provider; apiKey: string; baseUrl?: string | null },
  key = encryptionKey(),
) {
  const apiKey = input.apiKey.trim();
  if (apiKey.length < 8) throw new Error("That doesn't look like an API key");
  const values = {
    projectId,
    provider: input.provider,
    encryptedKey: encryptSecret(apiKey, key),
    last4: apiKey.slice(-4),
    baseUrl: validateBaseUrl(input.baseUrl),
    updatedAt: new Date(),
  };
  await db
    .insert(providerKeys)
    .values(values)
    .onConflictDoUpdate({ target: [providerKeys.projectId, providerKeys.provider], set: values });
}

/** Masked list for the UI: never returns the key. */
export function listProviderKeys(db: Db, projectId: string): Promise<ProviderKeySummary[]> {
  return db
    .select({
      provider: providerKeys.provider,
      last4: providerKeys.last4,
      baseUrl: providerKeys.baseUrl,
      updatedAt: providerKeys.updatedAt,
    })
    .from(providerKeys)
    .where(eq(providerKeys.projectId, projectId));
}

/** Decrypted key for server-side use (worker). Null if the project has none. */
export async function getProviderKey(
  db: Db,
  projectId: string,
  provider: Provider,
  key = encryptionKey(),
): Promise<{ apiKey: string; baseUrl: string | null } | null> {
  const [row] = await db
    .select()
    .from(providerKeys)
    .where(and(eq(providerKeys.projectId, projectId), eq(providerKeys.provider, provider)))
    .limit(1);
  return row ? { apiKey: decryptSecret(row.encryptedKey, key), baseUrl: row.baseUrl } : null;
}

export async function deleteProviderKey(db: Db, projectId: string, provider: Provider) {
  await db
    .delete(providerKeys)
    .where(and(eq(providerKeys.projectId, projectId), eq(providerKeys.provider, provider)));
}
