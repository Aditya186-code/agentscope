import { getPrice, type ModelPrice } from "@agentscope/pricing";
import { and, eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { modelPrices } from "./schema.ts";

export interface ModelPriceInput {
  model: string;
  input: number;
  output: number;
  /** Defaults to 10% of input. */
  cacheRead?: number;
  /** Defaults to the input price. */
  cacheWrite?: number;
}

const ok = (n: number) => Number.isFinite(n) && n >= 0 && n < 100_000;

export async function setModelPrice(db: Db, projectId: string, p: ModelPriceInput) {
  const model = p.model.trim().toLowerCase().slice(0, 128);
  if (!model) throw new Error("Model id is required");
  const cacheRead = p.cacheRead ?? p.input * 0.1;
  const cacheWrite = p.cacheWrite ?? p.input;
  if (![p.input, p.output, cacheRead, cacheWrite].every(ok))
    throw new Error("Prices must be numbers ≥ 0 (USD per 1M tokens)");
  const row = {
    projectId,
    model,
    input: String(p.input),
    output: String(p.output),
    cacheRead: String(cacheRead),
    cacheWrite: String(cacheWrite),
    updatedAt: new Date(),
  };
  await db
    .insert(modelPrices)
    .values(row)
    .onConflictDoUpdate({ target: [modelPrices.projectId, modelPrices.model], set: row });
  return model;
}

export async function deleteModelPrice(db: Db, projectId: string, model: string) {
  const rows = await db
    .delete(modelPrices)
    .where(and(eq(modelPrices.projectId, projectId), eq(modelPrices.model, model)))
    .returning({ model: modelPrices.model });
  return rows.length > 0;
}

export function listModelPrices(db: Db, projectId: string) {
  return db
    .select()
    .from(modelPrices)
    .where(eq(modelPrices.projectId, projectId))
    .orderBy(modelPrices.model);
}

/** The project's prices in the shape `calculateCost` takes. */
export async function customPrices(db: Db, projectId: string): Promise<Record<string, ModelPrice>> {
  const out: Record<string, ModelPrice> = {};
  for (const r of await listModelPrices(db, projectId))
    out[r.model] = {
      input: Number(r.input),
      output: Number(r.output),
      cacheRead: Number(r.cacheRead),
      cacheWrite: Number(r.cacheWrite),
    };
  return out;
}

/** Models from `seen` that neither the built-in table nor the project's prices cover. */
export function unpricedModels(seen: string[], custom: Record<string, ModelPrice>): string[] {
  return [...new Set(seen)].filter((m) => m && !getPrice(m, custom)).sort();
}
