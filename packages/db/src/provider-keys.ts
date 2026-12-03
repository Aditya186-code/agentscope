import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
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

/** Every key that can decrypt: the current one, then AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS (comma-separated, base64). */
export function encryptionKeys(env: NodeJS.ProcessEnv = process.env): Buffer[] {
  const previous = (env.AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => {
      const b = Buffer.from(k, "base64");
      if (b.length !== 32)
        throw new Error("AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS entries must be 32 bytes, base64");
      return b;
    });
  return [encryptionKey(env), ...previous];
}

/** Short public id of a key (which key sealed a secret), not secret itself. */
export const keyId = (key: Buffer) => createHash("sha256").update(key).digest("hex").slice(0, 8);

/**
 * AES-256-GCM. Format: "v2.<keyId>.<iv>.<tag>.<ciphertext>" (base64url parts). `aad` binds the
 * ciphertext to where it's stored (project + provider), so a value copied into another
 * row fails to decrypt. Reads the older "v1.<iv>.<tag>.<ciphertext>" too.
 */
export function encryptSecret(plain: string, key: Buffer, aad = ""): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "v2",
    keyId(key),
    ...[iv, cipher.getAuthTag(), data].map((p) => p.toString("base64url")),
  ].join(".");
}

export function decryptSecret(sealed: string, keys: Buffer | Buffer[], aad = ""): string {
  const list = Array.isArray(keys) ? keys : [keys];
  const parts = sealed.split(".");
  let key: Buffer | undefined;
  let iv: string | undefined;
  let tag: string | undefined;
  let data: string | undefined;
  let withAad = false;
  if (parts[0] === "v2" && parts.length === 5) {
    key = list.find((k) => keyId(k) === parts[1]);
    if (!key) throw new Error("secret was sealed with a key that isn't configured");
    [, , iv, tag, data] = parts;
    withAad = true;
  } else if (parts[0] === "v1" && parts.length === 4) {
    [, iv, tag, data] = parts;
  } else throw new Error("unknown secret format");
  const tryKeys = key ? [key] : list;
  for (const k of tryKeys) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(iv as string, "base64url"));
      if (withAad) decipher.setAAD(Buffer.from(aad, "utf8"));
      decipher.setAuthTag(Buffer.from(tag as string, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(data as string, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      // wrong key or tampered: try the next one (v1 only has no key id)
    }
  }
  throw new Error("couldn't decrypt secret (wrong key or tampered value)");
}

/**
 * Where provider keys come from. "db" (default): per project, encrypted in Postgres.
 * "env": nothing is stored; every project uses the server's ANTHROPIC_API_KEY
 * (single-tenant self-host, or teams that don't want keys in the database).
 */
export function providerKeyMode(env: NodeJS.ProcessEnv = process.env): "db" | "env" {
  return env.AGENTSCOPE_PROVIDER_KEYS === "env" ? "env" : "db";
}

const aadFor = (projectId: string, provider: Provider) => `${projectId}:${provider}`;

/** IPv4/IPv6 literals that point inside a network (loopback, private, link-local/metadata, CGNAT). */
function isInternalIp(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h.includes(":"))
    return (
      h === "::1" ||
      h === "::" ||
      /^f[cd]/.test(h) ||
      /^fe[89ab]/.test(h) ||
      h.startsWith("::ffff:")
    );
  return false;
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
  const host = u.hostname.toLowerCase();
  const local = host === "localhost" || host === "127.0.0.1";
  const dev = env.NODE_ENV !== "production";
  if (local && dev && (u.protocol === "http:" || u.protocol === "https:"))
    return u.toString().replace(/\/$/, "");
  if (u.protocol !== "https:")
    throw new Error("Base URL must use https (http://localhost is allowed in development)");
  if (
    local ||
    isInternalIp(host) ||
    /(^|\.)(localhost|internal|local|localdomain)$/.test(host) ||
    u.username ||
    u.password
  )
    throw new Error("Base URL must be a public https host (no internal addresses or credentials)");
  return u.toString().replace(/\/$/, "");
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
  if (providerKeyMode() === "env")
    throw new Error("This server uses its own ANTHROPIC_API_KEY; project keys aren't stored.");
  const apiKey = input.apiKey.trim();
  if (apiKey.length < 8) throw new Error("That doesn't look like an API key");
  const values = {
    projectId,
    provider: input.provider,
    encryptedKey: encryptSecret(apiKey, key, aadFor(projectId, input.provider)),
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
  keys: Buffer | Buffer[] = encryptionKeys(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ apiKey: string; baseUrl: string | null } | null> {
  if (providerKeyMode(env) === "env")
    return env.ANTHROPIC_API_KEY
      ? { apiKey: env.ANTHROPIC_API_KEY, baseUrl: env.ANTHROPIC_BASE_URL || null }
      : null;
  const [row] = await db
    .select()
    .from(providerKeys)
    .where(and(eq(providerKeys.projectId, projectId), eq(providerKeys.provider, provider)))
    .limit(1);
  if (!row) return null;
  return {
    apiKey: decryptSecret(row.encryptedKey, keys, aadFor(projectId, provider)),
    baseUrl: row.baseUrl,
  };
}

/**
 * Re-encrypts every stored key with the current encryption key (and the v2 format).
 * Run after rotating AGENTSCOPE_ENCRYPTION_KEY with the old one in ..._PREVIOUS.
 */
export async function rotateProviderKeys(db: Db, keys: Buffer[] = encryptionKeys()) {
  const [current] = keys;
  if (!current) throw new Error("no encryption key");
  const prefix = `v2.${keyId(current)}.`;
  let rotated = 0;
  // Rows no configured key can open are reported, not fatal: rotate what we can.
  const failed: { projectId: string; provider: string }[] = [];
  for (const row of await db.select().from(providerKeys)) {
    if (row.encryptedKey.startsWith(prefix)) continue;
    const aad = aadFor(row.projectId, row.provider as Provider);
    let plain: string;
    try {
      plain = decryptSecret(row.encryptedKey, keys, aad);
    } catch {
      failed.push({ projectId: row.projectId, provider: row.provider });
      continue;
    }
    await db
      .update(providerKeys)
      .set({ encryptedKey: encryptSecret(plain, current, aad) })
      .where(and(eq(providerKeys.id, row.id)));
    rotated++;
  }
  return { rotated, failed };
}

export async function deleteProviderKey(db: Db, projectId: string, provider: Provider) {
  await db
    .delete(providerKeys)
    .where(and(eq(providerKeys.projectId, projectId), eq(providerKeys.provider, provider)));
}
