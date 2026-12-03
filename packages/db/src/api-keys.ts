import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "./client.ts";
import { type ApiKeyScope, apiKeys, organizations, projects } from "./schema.ts";

export const API_KEY_PREFIX = "as_live_";
const KEY_RE = /^as_live_[A-Za-z0-9_-]{43}$/;

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** 32 random bytes → `as_live_` + 43 base64url chars. Only the hash is stored. */
export function generateApiKey() {
  const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, API_KEY_PREFIX.length + 6), hash: hashApiKey(key) };
}

export function looksLikeApiKey(key: string): boolean {
  return KEY_RE.test(key);
}

/** Creates a key and returns the raw value. It can't be recovered later. */
export async function createApiKey(
  db: Db,
  projectId: string,
  name: string,
  scope: ApiKeyScope = "ingest",
) {
  const { key, prefix, hash } = generateApiKey();
  const [row] = await db
    .insert(apiKeys)
    .values({ projectId, name, prefix, keyHash: hash, scope })
    .returning({ id: apiKeys.id });
  if (!row) throw new Error("failed to create api key");
  return { id: row.id, key, prefix };
}

export interface KeyRecord {
  id: string;
  projectId: string;
}

export interface ApiKeyResolverOptions {
  lookup: (hash: string) => Promise<KeyRecord | null>;
  touch: (keyId: string) => Promise<void>;
  /** How long a valid key is trusted without re-checking (revocation delay). */
  ttlMs?: number;
  /** How long an unknown key is remembered as invalid (blunts brute force / bad clients). */
  negativeTtlMs?: number;
  /** Minimum gap between `last_used_at` writes per key. */
  touchIntervalMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * Resolves raw API keys to project ids with an in-memory cache, so the hot path
 * does no DB query. Revoked keys stop working immediately when the revoker
 * publishes on `KEY_REVOKED_CHANNEL` (see `evict`), and within `ttlMs` otherwise.
 */
export class ApiKeyResolver {
  private cache = new Map<string, { record: KeyRecord | null; expires: number }>();
  private lastTouch = new Map<string, number>();
  private readonly o: Required<ApiKeyResolverOptions>;

  constructor(opts: ApiKeyResolverOptions) {
    this.o = {
      ttlMs: 60_000,
      negativeTtlMs: 5_000,
      touchIntervalMs: 60_000,
      maxEntries: 10_000,
      now: Date.now,
      ...opts,
    };
  }

  async resolve(rawKey: string | null | undefined): Promise<string | null> {
    if (!rawKey || !looksLikeApiKey(rawKey)) return null;
    const hash = hashApiKey(rawKey);
    const now = this.o.now();

    let entry = this.cache.get(hash);
    if (!entry || entry.expires <= now) {
      const record = await this.o.lookup(hash);
      entry = { record, expires: now + (record ? this.o.ttlMs : this.o.negativeTtlMs) };
      if (this.cache.size >= this.o.maxEntries) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      this.cache.set(hash, entry);
    }

    const record = entry.record;
    if (!record) return null;

    const last = this.lastTouch.get(record.id);
    if (last === undefined || now - last >= this.o.touchIntervalMs) {
      this.lastTouch.set(record.id, now);
      this.o.touch(record.id).catch((err) => console.warn("api key touch failed", err));
    }
    return record.projectId;
  }

  /** Forgets a key (by id) so the next request re-checks the database. */
  evict(keyId: string) {
    for (const [hash, entry] of this.cache) if (entry.record?.id === keyId) this.cache.delete(hash);
  }
}

/** Redis pub/sub channel; message = revoked api_keys.id. */
export const KEY_REVOKED_CHANNEL = "agentscope:api-key-revoked";

/** Resolves keys of one scope only: an ingest key can't read, a read key can't write. */
export function createDbApiKeyResolver(
  db: Db,
  opts: Partial<ApiKeyResolverOptions> & { scope?: ApiKeyScope } = {},
) {
  const { scope = "ingest", ...rest } = opts;
  return new ApiKeyResolver({
    lookup: async (hash) => {
      const [row] = await db
        .select({ id: apiKeys.id, projectId: apiKeys.projectId })
        .from(apiKeys)
        .where(and(eq(apiKeys.keyHash, hash), eq(apiKeys.scope, scope), isNull(apiKeys.revokedAt)))
        .limit(1);
      return row ?? null;
    },
    touch: async (id) => {
      await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, id));
    },
    ...rest,
  });
}

/**
 * Finds a project by "orgSlug/projectSlug", or by bare project slug when that's
 * unambiguous. Every workspace has a "default" project, so a bare slug matching
 * several projects throws instead of guessing.
 */
export async function findProjectBySlug(db: Db, ref: string) {
  const [orgSlug, projectSlug] = ref.includes("/") ? ref.split("/", 2) : [null, ref];
  const rows = await db
    .select({ project: projects, orgSlug: organizations.slug })
    .from(projects)
    .innerJoin(organizations, eq(organizations.id, projects.orgId))
    .where(
      orgSlug
        ? and(eq(projects.slug, projectSlug as string), eq(organizations.slug, orgSlug))
        : eq(projects.slug, projectSlug as string),
    )
    .limit(20);
  if (rows.length > 1)
    throw new Error(
      `'${ref}' matches ${rows.length} projects; use org/project, one of: ${rows
        .map((r) => `${r.orgSlug}/${r.project.slug}`)
        .join(", ")}`,
    );
  return rows[0]?.project ?? null;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/** Keys for a project, newest first. Never includes the secret or its hash. */
export function listApiKeys(db: Db, projectId: string): Promise<ApiKeySummary[]> {
  return db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      prefix: apiKeys.prefix,
      scope: apiKeys.scope,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.projectId, projectId))
    .orderBy(desc(apiKeys.createdAt));
}

/** Revokes a key only if it belongs to `projectId`. Returns whether a key was revoked. */
export async function revokeApiKey(db: Db, projectId: string, keyId: string): Promise<boolean> {
  const rows = await db
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.projectId, projectId), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id });
  return rows.length > 0;
}
