import { randomBytes } from "node:crypto";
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
  listProviderKeys,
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
    parts[3] = Buffer.from("tampered").toString("base64url");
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

describe("validateBaseUrl", () => {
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
    await deleteProviderKey(db, pid, "anthropic");
    expect(await getProviderKey(db, pid, "anthropic", KEY)).toBeNull();
  });
});
