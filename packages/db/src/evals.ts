import type { ExperimentUpload } from "@agentscope/schema";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { datasetItems, datasets, experimentResults, experiments } from "./schema.ts";

// Datasets and experiments are small relational data, so they live in Postgres.
// Every function takes the project id and only touches that project's rows.

const CHUNK = 500;

export type Dataset = typeof datasets.$inferSelect;
export type DatasetItem = typeof datasetItems.$inferSelect;
export type Experiment = typeof experiments.$inferSelect;
export type ExperimentResultRow = typeof experimentResults.$inferSelect;

export const MAX_DATASET_ITEMS_SHOWN = 1000;

/** True for a Postgres unique-constraint violation (e.g. a duplicate dataset name). */
export const isUniqueViolation = (err: unknown) =>
  (err as { code?: string })?.code === "23505" ||
  (err as { cause?: { code?: string } })?.cause?.code === "23505";

export async function createDataset(
  db: Db,
  projectId: string,
  name: string,
  description?: string | null,
): Promise<Dataset> {
  const [row] = await db
    .insert(datasets)
    .values({ projectId, name, description: description || null })
    .returning();
  if (!row) throw new Error("dataset insert returned nothing");
  return row;
}

export async function listDatasets(db: Db, projectId: string) {
  return db
    .select({
      id: datasets.id,
      name: datasets.name,
      description: datasets.description,
      createdAt: datasets.createdAt,
      items: sql<number>`(select count(*) from dataset_items i where i.dataset_id = "datasets"."id")::int`,
      experiments: sql<number>`(select count(*) from experiments e where e.dataset_id = "datasets"."id")::int`,
    })
    .from(datasets)
    .where(eq(datasets.projectId, projectId))
    .orderBy(desc(datasets.createdAt));
}

export async function getDataset(db: Db, projectId: string, id: string): Promise<Dataset | null> {
  const [row] = await db
    .select()
    .from(datasets)
    .where(and(eq(datasets.projectId, projectId), eq(datasets.id, id)));
  return row ?? null;
}

export async function getDatasetByName(db: Db, projectId: string, name: string) {
  const [row] = await db
    .select()
    .from(datasets)
    .where(and(eq(datasets.projectId, projectId), eq(datasets.name, name)));
  return row ?? null;
}

export async function updateDataset(
  db: Db,
  projectId: string,
  id: string,
  patch: { name?: string; description?: string | null },
): Promise<boolean> {
  const rows = await db
    .update(datasets)
    .set(patch)
    .where(and(eq(datasets.projectId, projectId), eq(datasets.id, id)))
    .returning({ id: datasets.id });
  return rows.length > 0;
}

export async function deleteDataset(db: Db, projectId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(datasets)
    .where(and(eq(datasets.projectId, projectId), eq(datasets.id, id)))
    .returning({ id: datasets.id });
  return rows.length > 0;
}

/** Items oldest first (stable order for experiments and exports). */
export async function listDatasetItems(
  db: Db,
  projectId: string,
  datasetId: string,
  limit = MAX_DATASET_ITEMS_SHOWN,
): Promise<DatasetItem[]> {
  if (!(await getDataset(db, projectId, datasetId))) return [];
  return db
    .select()
    .from(datasetItems)
    .where(eq(datasetItems.datasetId, datasetId))
    .orderBy(asc(datasetItems.seq))
    .limit(limit);
}

export interface NewDatasetItem {
  input: unknown;
  expected?: unknown;
  metadata?: Record<string, unknown>;
  sourceTraceId?: string | null;
  sourceSpanId?: string | null;
}

/** Adds items to one of the project's datasets. Returns how many were added (0 if not found). */
export async function addDatasetItems(
  db: Db,
  projectId: string,
  datasetId: string,
  items: NewDatasetItem[],
): Promise<number> {
  if (items.length === 0 || !(await getDataset(db, projectId, datasetId))) return 0;
  const rows = items.map((it) => ({
    datasetId,
    input: it.input ?? null,
    expected: it.expected ?? null,
    metadata: it.metadata ?? null,
    sourceTraceId: it.sourceTraceId ?? null,
    sourceSpanId: it.sourceSpanId ?? null,
  }));
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += CHUNK)
      await tx.insert(datasetItems).values(rows.slice(i, i + CHUNK));
  });
  return rows.length;
}

/** Only items in this project's datasets. */
const ownedItem = (projectId: string, itemId: string) =>
  and(
    eq(datasetItems.id, itemId),
    sql`"dataset_items"."dataset_id" in (select d.id from datasets d where d.project_id = ${projectId})`,
  );

export async function getDatasetItem(db: Db, projectId: string, itemId: string) {
  const [row] = await db.select().from(datasetItems).where(ownedItem(projectId, itemId));
  return row ?? null;
}

export async function updateDatasetItem(
  db: Db,
  projectId: string,
  itemId: string,
  patch: { input?: unknown; expected?: unknown },
): Promise<boolean> {
  const rows = await db
    .update(datasetItems)
    .set({ ...patch, updatedAt: new Date() })
    .where(ownedItem(projectId, itemId))
    .returning({ id: datasetItems.id });
  return rows.length > 0;
}

export async function deleteDatasetItem(db: Db, projectId: string, itemId: string) {
  const rows = await db
    .delete(datasetItems)
    .where(ownedItem(projectId, itemId))
    .returning({ id: datasetItems.id });
  return rows.length > 0;
}

/** One JSON object per line: {"input":…,"expected":…,"metadata":…}. */
export function toJsonl(items: Pick<DatasetItem, "input" | "expected" | "metadata">[]): string {
  return items
    .map((it) =>
      JSON.stringify({
        input: it.input,
        ...(it.expected != null ? { expected: it.expected } : {}),
        ...(it.metadata ? { metadata: it.metadata } : {}),
      }),
    )
    .join("\n");
}

/**
 * Saves an uploaded experiment and its results in one transaction.
 * Idempotent: re-uploading the same id is a no-op. A dataset id from another
 * project is dropped.
 */
export async function saveExperiment(
  db: Db,
  projectId: string,
  upload: ExperimentUpload,
  summary: Record<string, unknown>,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    let datasetId = upload.datasetId ?? null;
    if (datasetId) {
      const [d] = await tx
        .select({ id: datasets.id })
        .from(datasets)
        .where(and(eq(datasets.projectId, projectId), eq(datasets.id, datasetId)));
      if (!d) datasetId = null;
    }
    const inserted = await tx
      .insert(experiments)
      .values({
        id: upload.id,
        projectId,
        datasetId,
        name: upload.name,
        gitSha: upload.gitSha ?? null,
        branch: upload.branch ?? null,
        scorers: upload.scorers,
        metadata: upload.metadata,
        summary,
      })
      .onConflictDoNothing()
      .returning({ id: experiments.id });
    if (inserted.length === 0) return false;
    const rows = upload.results.map((r, position) => ({
      experimentId: upload.id,
      position,
      itemId: r.itemId ?? null,
      input: r.input ?? null,
      expected: r.expected ?? null,
      output: r.output ?? null,
      error: r.error ?? null,
      traceId: r.traceId ?? null,
      scores: r.scores,
      costUsd: r.costUsd === undefined ? null : String(r.costUsd),
      latencyMs: r.latencyMs === undefined ? null : Math.round(r.latencyMs),
    }));
    for (let i = 0; i < rows.length; i += CHUNK)
      await tx.insert(experimentResults).values(rows.slice(i, i + CHUNK));
    return true;
  });
}

export async function listExperiments(
  db: Db,
  projectId: string,
  opts: { datasetId?: string; limit?: number } = {},
) {
  return db
    .select({
      id: experiments.id,
      name: experiments.name,
      datasetId: experiments.datasetId,
      datasetName: datasets.name,
      gitSha: experiments.gitSha,
      branch: experiments.branch,
      summary: experiments.summary,
      createdAt: experiments.createdAt,
    })
    .from(experiments)
    .leftJoin(datasets, eq(datasets.id, experiments.datasetId))
    .where(
      and(
        eq(experiments.projectId, projectId),
        opts.datasetId ? eq(experiments.datasetId, opts.datasetId) : undefined,
      ),
    )
    .orderBy(desc(experiments.createdAt))
    .limit(opts.limit ?? 200);
}

export async function getExperiment(db: Db, projectId: string, id: string) {
  const [experiment] = await db
    .select({ e: experiments, datasetName: datasets.name })
    .from(experiments)
    .leftJoin(datasets, eq(datasets.id, experiments.datasetId))
    .where(and(eq(experiments.projectId, projectId), eq(experiments.id, id)));
  if (!experiment) return null;
  const results = await db
    .select()
    .from(experimentResults)
    .where(eq(experimentResults.experimentId, id))
    .orderBy(asc(experimentResults.position));
  return { ...experiment.e, datasetName: experiment.datasetName, results };
}

/** Newest experiment on a dataset (optionally on a branch), with results: the CI baseline. */
export async function latestExperiment(
  db: Db,
  projectId: string,
  opts: { datasetId: string; branch?: string; excludeId?: string },
) {
  const [row] = await db
    .select({ id: experiments.id })
    .from(experiments)
    .where(
      and(
        eq(experiments.projectId, projectId),
        eq(experiments.datasetId, opts.datasetId),
        opts.branch ? eq(experiments.branch, opts.branch) : undefined,
        opts.excludeId ? sql`${experiments.id} <> ${opts.excludeId}` : undefined,
      ),
    )
    .orderBy(desc(experiments.createdAt))
    .limit(1);
  return row ? getExperiment(db, projectId, row.id) : null;
}

export async function deleteExperiment(db: Db, projectId: string, id: string) {
  const rows = await db
    .delete(experiments)
    .where(and(eq(experiments.projectId, projectId), eq(experiments.id, id)))
    .returning({ id: experiments.id });
  return rows.length > 0;
}
