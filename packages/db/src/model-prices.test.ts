import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import { mergeEvents } from "./merge.ts";
import {
  customPrices,
  deleteModelPrice,
  listModelPrices,
  setModelPrice,
  unpricedModels,
} from "./model-prices.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
let pid: string;
beforeAll(async () => {
  const [org] = await db
    .insert(organizations)
    .values({ name: "m", slug: `m-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "m", slug: "m" })
    .returning();
  pid = p?.id as string;
});

describe("model prices", () => {
  it("stores custom prices (lowercased, defaults for cache) and updates them", async () => {
    expect(await setModelPrice(db, pid, { model: " Gemini-X ", input: 2, output: 12 })).toBe(
      "gemini-x",
    );
    await setModelPrice(db, pid, { model: "gemini-x", input: 3, output: 12 });
    expect(await customPrices(db, pid)).toEqual({
      "gemini-x": { input: 3, output: 12, cacheRead: 0.3, cacheWrite: 3 },
    });
    await expect(setModelPrice(db, pid, { model: "x", input: -1, output: 1 })).rejects.toThrow();
    expect(
      unpricedModels(["gemini-x", "gpt-5", "mystery-1", "mystery-1"], await customPrices(db, pid)),
    ).toEqual(["mystery-1"]);
    expect(await deleteModelPrice(db, pid, "gemini-x")).toBe(true);
    expect(await listModelPrices(db, pid)).toEqual([]);
  });

  it("mergeEvents uses custom prices for cost", () => {
    const [row] = mergeEvents(
      pid,
      [
        {
          type: "span-end",
          span: {
            id: "s",
            traceId: "t",
            endTime: new Date().toISOString(),
            status: "ok",
            model: "gemini-x",
            usage: {
              promptTokens: 1_000_000,
              completionTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        },
      ],
      { "gemini-x": { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2 } },
    );
    expect(Number(row?.costUsd)).toBeCloseTo(2);
  });
});
