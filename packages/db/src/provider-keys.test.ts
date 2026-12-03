import { createCipheriv, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import {
  decryptSecret,
  deleteProviderKey,
  encryptionKey,
  encryptSecret,
  getProviderKey,
  keyId,
  listProviderKeys,
  providerKeyMode,
  rotateProviderKeys,
  setProviderKey,
  validateBaseUrl,
} from "./provider-keys.ts";
import { organizations, projects, providerKeys } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
const KEY = randomBytes(32);

describe("secret encryption", () => {
  it("round-trips and uses a fresh IV each time", () => {
    const a = encryptSecret("sk-ant-secret", KEY);
    const b = encryptSecret("sk-ant-secret", KEY);
    expect(a).not.toBe(b);
    expect(a).not.toContain("secret");
    expect(decryptSecret(a, KEY)).toBe("sk-ant-secret");
  });
  it("fails with the wrong key or a tampered value", () => {
    const sealed = encryptSecret("sk-ant-secret", KEY);
    expect(() => decryptSecret(sealed, randomBytes(32))).toThrow();
    const parts = sealed.split(".");
    parts[4] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."), KEY)).toThrow();
  });
  it("derives a stable key from BETTER_AUTH_SECRET, or uses the explicit one", () => {
    const env = { BETTER_AUTH_SECRET: "x".repeat(32) } as NodeJS.ProcessEnv;
    expect(encryptionKey(env).equals(encryptionKey(env))).toBe(true);
    const explicit = randomBytes(32);
    expect(
      encryptionKey({
        AGENTSCOPE_ENCRYPTION_KEY: explicit.toString("base64"),
      } as NodeJS.ProcessEnv).equals(explicit),
    ).toBe(true);
    expect(() =>
      encryptionKey({ AGENTSCOPE_ENCRYPTION_KEY: "short" } as NodeJS.ProcessEnv),
    ).toThrow();
  });
});

describe("hardening", () => {
  it("binds a secret to where it's stored (AAD)", () => {
    const sealed = encryptSecret("sk-ant-a", KEY, "projA:anthropic");
    expect(sealed.startsWith(`v2.${keyId(KEY)}.`)).toBe(true);
    expect(decryptSecret(sealed, KEY, "projA:anthropic")).toBe("sk-ant-a");
    expect(() => decryptSecret(sealed, KEY, "projB:anthropic")).toThrow();
  });
  it("still reads v1 secrets and decrypts with previous keys", () => {
    const old = randomBytes(32);
    const v1 = (() => {
      // v1 = "v1.<iv>.<tag>.<data>" without AAD (what older versions wrote)
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", old, iv);
      const d = Buffer.concat([c.update("sk-ant-old", "utf8"), c.final()]);
      return ["v1", iv, c.getAuthTag(), d]
        .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
        .join(".");
    })();
    expect(decryptSecret(v1, [KEY, old])).toBe("sk-ant-old");
    const v2old = encryptSecret("sk-ant-x", old, "a");
    expect(decryptSecret(v2old, [KEY, old], "a")).toBe("sk-ant-x");
    expect(() => decryptSecret(v2old, [KEY], "a")).toThrow(/isn't configured/);
  });
  it("env mode stores nothing and uses the server key", async () => {
    expect(providerKeyMode({} as NodeJS.ProcessEnv)).toBe("db");
    const env = {
      AGENTSCOPE_PROVIDER_KEYS: "env",
      ANTHROPIC_API_KEY: "sk-ant-server",
    } as NodeJS.ProcessEnv;
    expect(providerKeyMode(env)).toBe("env");
    expect(await getProviderKey(db, crypto.randomUUID(), "anthropic", KEY, env)).toEqual({
      apiKey: "sk-ant-server",
      baseUrl: null,
    });
    expect(
      await getProviderKey(db, crypto.randomUUID(), "anthropic", KEY, {
        AGENTSCOPE_PROVIDER_KEYS: "env",
      } as NodeJS.ProcessEnv),
    ).toBeNull();
  });
});

describe("validateBaseUrl", () => {
  it("rejects internal addresses even over https", () => {
    for (const u of [
      "https://10.0.0.5",
      "https://192.168.1.1/v1",
      "https://172.20.0.1",
      "https://169.254.169.254",
      "https://127.0.0.1",
      "https://[::1]",
      "https://[fd00::1]",
      "https://metadata.google.internal",
      "https://user:pw@gw.example.com",
    ])
      expect(
        () => validateBaseUrl(u, { NODE_ENV: "production" } as NodeJS.ProcessEnv),
        u,
      ).toThrow();
    expect(
      validateBaseUrl("https://172.32.0.1", { NODE_ENV: "production" } as NodeJS.ProcessEnv),
    ).toBe("https://172.32.0.1");
  });
  it("allows https and dev localhost, rejects the rest", () => {
    expect(validateBaseUrl("")).toBeNull();
    expect(validateBaseUrl("https://gw.example.com/")).toBe("https://gw.example.com");
    expect(
      validateBaseUrl("http://localhost:4010", { NODE_ENV: "development" } as NodeJS.ProcessEnv),
    ).toBe("http://localhost:4010");
    expect(() =>
      validateBaseUrl("http://localhost:4010", { NODE_ENV: "production" } as NodeJS.ProcessEnv),
    ).toThrow();
    expect(() => validateBaseUrl("http://169.254.169.254")).toThrow();
    expect(() => validateBaseUrl("not a url")).toThrow();
  });
});

describe("provider keys in the database", () => {
  it("stores encrypted, lists masked, replaces, deletes", async () => {
    const [org] = await db
      .insert(organizations)
      .values({ name: "k", slug: `k-${crypto.randomUUID()}` })
      .returning();
    const [project] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "k", slug: "k" })
      .returning();
    const pid = project?.id as string;

    await setProviderKey(db, pid, { provider: "anthropic", apiKey: "sk-ant-first-1111" }, KEY);
    await setProviderKey(db, pid, { provider: "anthropic", apiKey: "sk-ant-second-2222" }, KEY);
    const [raw] = await db.select().from(providerKeys).where(eq(providerKeys.projectId, pid));
    expect(JSON.stringify(raw)).not.toContain("sk-ant");
    expect(await listProviderKeys(db, pid)).toEqual([
      expect.objectContaining({ provider: "anthropic", last4: "2222", baseUrl: null }),
    ]);
    expect(await getProviderKey(db, pid, "anthropic", KEY)).toEqual({
      apiKey: "sk-ant-second-2222",
      baseUrl: null,
    });
    await expect(
      setProviderKey(db, pid, { provider: "anthropic", apiKey: "x" }, KEY),
    ).rejects.toThrow();
    // The ciphertext is bound to its project: copying it to another project's row fails.
    const [other] = await db
      .insert(projects)
      .values({ orgId: org?.id as string, name: "k2", slug: "k2" })
      .returning();
    await db.insert(providerKeys).values({
      ...(raw as typeof providerKeys.$inferInsert),
      id: undefined,
      projectId: other?.id as string,
    });
    await expect(getProviderKey(db, other?.id as string, "anthropic", KEY)).rejects.toThrow();

    // Rotation: re-encrypt with a new key; the old key is only needed during the switch.
    const next = randomBytes(32);
    expect((await rotateProviderKeys(db, [next, KEY])).rotated).toBeGreaterThanOrEqual(1);
    expect(await getProviderKey(db, pid, "anthropic", [next])).toEqual({
      apiKey: "sk-ant-second-2222",
      baseUrl: null,
    });
    await deleteProviderKey(db, other?.id as string, "anthropic");

    await deleteProviderKey(db, pid, "anthropic");
    expect(await getProviderKey(db, pid, "anthropic", KEY)).toBeNull();
  });
});
