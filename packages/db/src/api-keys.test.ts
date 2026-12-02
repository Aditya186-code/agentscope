import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import {
  ApiKeyResolver,
  createApiKey,
  createDbApiKeyResolver,
  generateApiKey,
  hashApiKey,
  listApiKeys,
  looksLikeApiKey,
  revokeApiKey,
} from "./api-keys.ts";
import { createDb } from "./client.ts";
import { apiKeys, organizations, projects } from "./schema.ts";

describe("generateApiKey", () => {
  it("creates well-formed, unique keys whose hash matches", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(looksLikeApiKey(a.key)).toBe(true);
    expect(a.key).not.toBe(b.key);
    expect(a.hash).toBe(hashApiKey(a.key));
    expect(a.key.startsWith(a.prefix)).toBe(true);
  });

  it("rejects malformed keys without hashing", () => {
    expect(looksLikeApiKey("as_live_short")).toBe(false);
    expect(looksLikeApiKey("sk-something")).toBe(false);
  });
});

describe("ApiKeyResolver (cache)", () => {
  const { key } = generateApiKey();
  const setup = () => {
    let t = 0;
    const lookup = vi.fn(async () => ({ id: "k1", projectId: "p1" }));
    const touch = vi.fn(async () => {});
    const r = new ApiKeyResolver({
      lookup,
      touch,
      ttlMs: 1000,
      touchIntervalMs: 500,
      now: () => t,
    });
    return { r, lookup, touch, advance: (ms: number) => (t += ms) };
  };

  it("hits the database once per TTL", async () => {
    const { r, lookup, advance } = setup();
    expect(await r.resolve(key)).toBe("p1");
    expect(await r.resolve(key)).toBe("p1");
    expect(lookup).toHaveBeenCalledTimes(1);
    advance(1000);
    await r.resolve(key);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("throttles last_used_at writes", async () => {
    const { r, touch, advance } = setup();
    await r.resolve(key);
    await r.resolve(key);
    expect(touch).toHaveBeenCalledTimes(1);
    advance(500);
    await r.resolve(key);
    expect(touch).toHaveBeenCalledTimes(2);
  });

  it("evict() makes a revoked key fail on the very next request", async () => {
    const { r, lookup } = setup();
    expect(await r.resolve(key)).toBe("p1");
    lookup.mockResolvedValueOnce(null as never);
    r.evict("k1");
    expect(await r.resolve(key)).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("returns null for missing or malformed keys without a lookup", async () => {
    const { r, lookup } = setup();
    expect(await r.resolve(undefined)).toBeNull();
    expect(await r.resolve("nope")).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("createDbApiKeyResolver (database)", () => {
  const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
  let projectId: string;

  beforeAll(async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "t", slug: `keys-${crypto.randomUUID()}` })
      .returning();
    if (!org) throw new Error("org insert failed");
    const [project] = await db
      .insert(projects)
      .values({ orgId: org.id, name: "t", slug: "p" })
      .returning();
    if (!project) throw new Error("project insert failed");
    projectId = project.id;
  });
  afterAll(() => client.end());

  it("resolves a valid key, rejects unknown and revoked keys", async () => {
    const { id, key } = await createApiKey(db, projectId, "test");
    const resolver = createDbApiKeyResolver(db, { ttlMs: 0, negativeTtlMs: 0 });

    expect(await resolver.resolve(key)).toBe(projectId);
    expect(await resolver.resolve(generateApiKey().key)).toBeNull();

    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, id));
    expect(await resolver.resolve(key)).toBeNull();
  });

  it("never stores the raw key", async () => {
    const { id, key } = await createApiKey(db, projectId, "test");
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, id));
    expect(JSON.stringify(row)).not.toContain(key);
    expect(row?.keyHash).toBe(hashApiKey(key));
  });

  it("lists keys without secrets and revokes only within the owning project", async () => {
    const { id } = await createApiKey(db, projectId, "ci");
    const list = await listApiKeys(db, projectId);
    const row = list.find((k) => k.id === id);
    expect(row).toMatchObject({ name: "ci", revokedAt: null });
    expect(Object.keys(row ?? {})).not.toContain("keyHash");

    expect(await revokeApiKey(db, crypto.randomUUID(), id)).toBe(false); // wrong project
    expect(await revokeApiKey(db, projectId, id)).toBe(true);
    expect(await revokeApiKey(db, projectId, id)).toBe(false); // already revoked
    expect((await listApiKeys(db, projectId)).find((k) => k.id === id)?.revokedAt).toBeInstanceOf(
      Date,
    );
  });
});
