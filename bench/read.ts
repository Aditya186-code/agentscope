/**
 * Dashboard read benchmark (docs/PLAN.md §10: pages < 200 ms on 1M spans).
 *
 *   pnpm bench:read                 # 1M spans (≈ 100k traces) into a throwaway project
 *   SPANS=200000 pnpm bench:read
 *   BENCH_KEEP=1 pnpm bench:read    # keep the data to try queries by hand
 *
 * Writes straight through the active SpanStore (ClickHouse when CLICKHOUSE_URL
 * is set), times the queries each dashboard page makes, then deletes the data.
 */
import { randomUUID } from "node:crypto";
import {
  createClickHouse,
  createDb,
  createSpanStore,
  type SpanStore,
  spanStoreKind,
  spans,
} from "@agentscope/db";
import type { IngestEvent } from "@agentscope/schema";
import { eq } from "drizzle-orm";

const SPANS = Number(process.env.SPANS ?? 1_000_000);
const PER_TRACE = 10;
const RUNS = 7;

const { db, client } = createDb(process.env.DATABASE_URL as string, { max: 4 });
const store: SpanStore = createSpanStore(db);
const kind = spanStoreKind();
// Postgres has a FK to projects; ClickHouse doesn't, so a random id is enough there.
let projectId: string = randomUUID();
let cleanupPg: (() => Promise<void>) | null = null;
if (kind === "postgres") {
  const { organizations, projects } = await import("@agentscope/db");
  const [org] = await db
    .insert(organizations)
    .values({ name: "Bench", slug: `bench-${projectId}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "b", slug: "b" })
    .returning();
  projectId = p?.id as string;
  cleanupPg = async () => {
    await db.delete(spans).where(eq(spans.projectId, projectId));
    await db.delete(organizations).where(eq(organizations.id, org?.id as string));
  };
}

const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
const NAMES = ["support-agent", "research-agent", "triage-agent"];
const now = Date.now();
const traces = Math.ceil(SPANS / PER_TRACE);

function traceEvents(i: number): IngestEvent[] {
  const t = `bt-${i}`;
  const start = now - Math.floor((i / traces) * 30 * 86_400_000); // spread over 30 days
  const iso = (ms: number) => new Date(start + ms).toISOString();
  const fail = i % 13 === 0;
  const out: IngestEvent[] = [];
  for (let k = 0; k < PER_TRACE; k++) {
    const id = `${t}-${k}`;
    const llm = k % 2 === 1;
    const model = MODELS[i % 3];
    out.push({
      type: "span-start",
      span: {
        id,
        traceId: t,
        parentId: k ? `${t}-0` : null,
        name: k ? (llm ? "llm" : "tool") : (NAMES[i % 3] as string),
        type: k ? (llm ? "llm" : "tool") : "agent",
        startTime: iso(k * 100),
        input: k ? { step: k } : { question: `order ${i} where is it?` },
        model: llm ? model : undefined,
        tags: k ? [] : [i % 2 ? "prod" : "staging"],
        attributes: {},
        userId: k ? undefined : `user-${i % 500}`,
      },
    });
    out.push({
      type: "span-end",
      span: {
        id,
        traceId: t,
        endTime: iso(k * 100 + 90 + (i % 7) * 50),
        status: fail && k === PER_TRACE - 1 ? "error" : "ok",
        // Realistic-ish payloads so full-text search scans real bytes.
        output: llm
          ? {
              text: `Your order ${i} ships soon. Step ${k} of the plan; anything else I can help with?`,
            }
          : { result: { tracking: `1Z${i}X${k}`, carrier: "UPS", status: "in transit" } },
        model: llm ? model : undefined,
        usage: llm
          ? {
              promptTokens: 1000 + (i % 900),
              completionTokens: 100,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            }
          : undefined,
      },
    });
  }
  return out;
}

async function time(label: string, fn: () => Promise<unknown>) {
  const ms: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const t0 = performance.now();
    await fn();
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  const p50 = ms[Math.floor(RUNS / 2)] as number;
  const max = ms.at(-1) as number;
  console.log(
    `  ${label.padEnd(40)} p50 ${p50.toFixed(0).padStart(4)} ms   max ${max.toFixed(0).padStart(4)} ms ${max < 200 ? "✓" : "✗"}`,
  );
  return max < 200;
}

try {
  console.log(
    `read bench: ${SPANS.toLocaleString()} spans / ${traces.toLocaleString()} traces → ${kind}`,
  );
  const t0 = performance.now();
  const CHUNK = 2000; // traces per write
  for (let i = 0; i < traces; i += CHUNK) {
    const events: IngestEvent[] = [];
    for (let j = i; j < Math.min(traces, i + CHUNK); j++) events.push(...traceEvents(j));
    await store.writeEvents(projectId, events);
  }
  console.log(`  loaded in ${((performance.now() - t0) / 1000).toFixed(1)} s\n`);

  const day = new Date(now - 86_400_000);
  const ok = [
    await time("traces list (newest 50)", () => store.listTraces(projectId, { limit: 50 })),
    await (async () => {
      let cursor: string | null = null;
      for (let p = 0; p < 19; p++)
        cursor = (await store.listTraces(projectId, { limit: 50, cursor })).nextCursor;
      return time("traces list, page 20 (cursor)", () =>
        store.listTraces(projectId, { limit: 50, cursor }),
      );
    })(),
    await time("traces list: errors + model + 24h", () =>
      store.listTraces(projectId, {
        limit: 50,
        filters: { status: "error", model: MODELS[0], since: day },
      }),
    ),
    await time("traces list: search 'order 4242'", () =>
      store.listTraces(projectId, { limit: 50, filters: { q: "order 4242" } }),
    ),
    await time("traces list: search output '1z4242x3'", () =>
      store.listTraces(projectId, { limit: 50, filters: { q: "1z4242x3" } }),
    ),
    await time("traces list: search miss + 24h", () =>
      store.listTraces(projectId, { limit: 50, filters: { q: "no such text", since: day } }),
    ),
    await time("filter dropdown values (facets)", () => store.getTraceFacets(projectId)),
    await time("overview 24h", () =>
      store.getOverview(projectId, { since: day, bucketSeconds: 3600 }),
    ),
    await time("overview 30d", () =>
      store.getOverview(projectId, {
        since: new Date(now - 30 * 86_400_000),
        bucketSeconds: 86_400,
      }),
    ),
    await time("tools page 7d (components)", () =>
      store.getComponents(projectId, { since: new Date(now - 7 * 86_400_000) }),
    ),
    await time("tools page trend (14 days)", () =>
      store.getComponentDays(projectId, ["tool:tool"], { since: new Date(now - 14 * 86_400_000) }),
    ),
    await time("Claude Code page 7d (one agent's runs)", () =>
      store.getCodingUsage(projectId, {
        since: new Date(now - 7 * 86_400_000),
        rootName: NAMES[0] as string,
      }),
    ),
    await time("trace detail (10 spans)", () =>
      store.getTraceSpans(projectId, `bt-${traces >> 1}`),
    ),
  ];
  const pass = ok.every(Boolean);
  console.log(pass ? "\n  ✓ every query < 200 ms" : "\n  ✗ some queries over 200 ms");
  process.exitCode = pass ? 0 : 1;
} finally {
  if (process.env.BENCH_KEEP) {
    console.log(`  kept the data: project ${projectId} (delete it yourself)`);
  } else if (kind === "clickhouse") {
    const ch = createClickHouse(process.env.CLICKHOUSE_URL as string);
    for (const table of ["spans", "traces"])
      await ch.command({
        query: `DELETE FROM ${table} WHERE project_id = {p:String}`,
        query_params: { p: projectId },
      });
    await ch.close();
  }
  if (!process.env.BENCH_KEEP) await cleanupPg?.();
  await client.end();
}
