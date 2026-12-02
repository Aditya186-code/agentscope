import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import {
  addDatasetItems,
  createDataset,
  deleteDataset,
  deleteDatasetItem,
  getDatasetByName,
  getExperiment,
  isUniqueViolation,
  latestExperiment,
  listDatasetItems,
  listDatasets,
  listExperiments,
  saveExperiment,
  toJsonl,
  updateDatasetItem,
} from "./evals.ts";
import { organizations, projects } from "./schema.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());

async function project() {
  const [org] = await db
    .insert(organizations)
    .values({ name: "e", slug: `e-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "e", slug: "e" })
    .returning();
  return p?.id as string;
}

let pid: string;
let other: string;
beforeAll(async () => {
  pid = await project();
  other = await project();
});

describe("datasets", () => {
  it("creates, lists with counts, rejects duplicate names", async () => {
    const d = await createDataset(db, pid, "refunds");
    await addDatasetItems(db, pid, d.id, [
      { input: { q: "a" }, expected: "A" },
      { input: { q: "b" }, sourceTraceId: "t1", sourceSpanId: "s1" },
    ]);
    const [row] = (await listDatasets(db, pid)).filter((x) => x.id === d.id);
    expect(row).toMatchObject({ name: "refunds", items: 2, experiments: 0 });
    await expect(createDataset(db, pid, "refunds")).rejects.toSatisfy(isUniqueViolation);
    expect((await getDatasetByName(db, pid, "refunds"))?.id).toBe(d.id);
  });

  it("keeps import order and exports JSONL", async () => {
    const d = await createDataset(db, pid, "ordered");
    const n = 30;
    await addDatasetItems(
      db,
      pid,
      d.id,
      Array.from({ length: n }, (_, i) => ({ input: i })),
    );
    const items = await listDatasetItems(db, pid, d.id);
    expect(items.map((i) => i.input)).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(toJsonl(items.slice(0, 2))).toBe('{"input":0}\n{"input":1}');
  });

  it("is scoped to the project", async () => {
    const d = await createDataset(db, pid, "private");
    expect(await addDatasetItems(db, other, d.id, [{ input: 1 }])).toBe(0);
    await addDatasetItems(db, pid, d.id, [{ input: 1 }]);
    const [item] = await listDatasetItems(db, pid, d.id);
    expect(await listDatasetItems(db, other, d.id)).toEqual([]);
    expect(await updateDatasetItem(db, other, item?.id as string, { expected: 2 })).toBe(false);
    expect(await deleteDatasetItem(db, other, item?.id as string)).toBe(false);
    expect(await deleteDataset(db, other, d.id)).toBe(false);
    expect(await updateDatasetItem(db, pid, item?.id as string, { expected: 2 })).toBe(true);
    expect((await listDatasetItems(db, pid, d.id))[0]?.expected).toBe(2);
    expect(await deleteDataset(db, pid, d.id)).toBe(true);
  });
});

describe("experiments", () => {
  it("saves once (idempotent), reads back in order, links the dataset", async () => {
    const d = await createDataset(db, pid, "exp-ds");
    const upload = {
      id: crypto.randomUUID(),
      name: "prompt v1",
      datasetId: d.id,
      branch: "main",
      scorers: [{ type: "exact" as const }],
      metadata: {},
      results: [
        {
          itemId: "i1",
          input: 1,
          output: 1,
          scores: { exact: { score: 1 } },
          costUsd: 0.01,
          latencyMs: 12.4,
        },
        { itemId: "i2", input: 2, error: "boom", scores: { exact: { score: 0 } } },
      ],
    };
    expect(await saveExperiment(db, pid, upload, { items: 2 })).toBe(true);
    expect(await saveExperiment(db, pid, upload, { items: 2 })).toBe(false);
    const e = await getExperiment(db, pid, upload.id);
    expect(e?.datasetName).toBe("exp-ds");
    expect(e?.results.map((r) => [r.itemId, r.error, r.latencyMs])).toEqual([
      ["i1", null, 12],
      ["i2", "boom", null],
    ]);
    expect(await getExperiment(db, other, upload.id)).toBeNull();
    expect((await listExperiments(db, pid, { datasetId: d.id })).map((x) => x.name)).toEqual([
      "prompt v1",
    ]);
  });

  it("finds the latest experiment on a dataset + branch (the CI baseline)", async () => {
    const d = await createDataset(db, pid, "baseline-ds");
    const mk = (name: string, branch: string) => ({
      id: crypto.randomUUID(),
      name,
      datasetId: d.id,
      branch,
      scorers: [],
      metadata: {},
      results: [{ input: 1, scores: {} }],
    });
    await saveExperiment(db, pid, mk("old main", "main"), {});
    await new Promise((r) => setTimeout(r, 5));
    await saveExperiment(db, pid, mk("new main", "main"), {});
    await saveExperiment(db, pid, mk("pr", "feat/x"), {});
    expect((await latestExperiment(db, pid, { datasetId: d.id, branch: "main" }))?.name).toBe(
      "new main",
    );
    expect((await latestExperiment(db, pid, { datasetId: d.id }))?.name).toBe("pr");
    expect(await latestExperiment(db, other, { datasetId: d.id })).toBeNull();
  });

  it("drops a dataset id from another project", async () => {
    const foreign = await createDataset(db, other, "theirs");
    const id = crypto.randomUUID();
    await saveExperiment(
      db,
      pid,
      {
        id,
        name: "x",
        datasetId: foreign.id,
        scorers: [],
        metadata: {},
        results: [{ input: 1, scores: {} }],
      },
      {},
    );
    expect((await getExperiment(db, pid, id))?.datasetId).toBeNull();
  });
});
