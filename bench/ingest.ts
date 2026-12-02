/**
 * Ingest load test (docs/PLAN.md §10: p99 < 20 ms, 1k+ spans/sec on a laptop).
 *
 *   pnpm bench:ingest
 *
 * Phase 1 (latency): a steady RATE spans/sec (default 2,000), p99 must be < 20 ms.
 * Phase 2 (throughput): as fast as CONNECTIONS can push for DURATION seconds.
 * Then waits for the worker to store everything and reports end-to-end spans/sec.
 *
 * Needs `pnpm dev` (ingest + worker) running. Uses a throwaway "bench" org that
 * is deleted at the end, so your projects never see bench data.
 */
import {
  createApiKey,
  createClickHouse,
  createDb,
  organizations,
  projects,
  spanStoreKind,
  spans,
} from "@agentscope/db";
import { createIngestQueue } from "@agentscope/queue";
import autocannon from "autocannon";
import { count, eq } from "drizzle-orm";

const INGEST = process.env.AGENTSCOPE_ENDPOINT ?? "http://localhost:4000";
const DURATION = Number(process.env.DURATION ?? 15);
const CONNECTIONS = Number(process.env.CONNECTIONS ?? 20);
const RATE = Number(process.env.RATE ?? 2000);
const SPANS_PER_REQUEST = Number(process.env.SPANS_PER_REQUEST ?? 50);

const { db, client } = createDb(process.env.DATABASE_URL as string, { max: 2 });
const slug = `bench-${Date.now()}`;
const [org] = await db.insert(organizations).values({ name: "Bench", slug }).returning();
if (!org) throw new Error("could not create bench org");
const [project] = await db
  .insert(projects)
  .values({ orgId: org.id, name: "Bench", slug: "bench" })
  .returning();
if (!project) throw new Error("could not create bench project");
const { key } = await createApiKey(db, project.id, "bench");

let n = 0;
/** A realistic batch: one trace, root + llm/tool children, start+end events, small payloads. */
function body() {
  const t = `bench-${process.pid}-${n++}`;
  const now = Date.now();
  const iso = (ms: number) => new Date(now + ms).toISOString();
  const batch: unknown[] = [];
  for (let i = 0; i < SPANS_PER_REQUEST; i++) {
    const id = `${t}-${i}`;
    const llm = i % 3 === 1;
    batch.push({
      type: "span-start",
      span: {
        id,
        traceId: t,
        parentId: i === 0 ? null : `${t}-0`,
        name: i === 0 ? "bench-agent" : llm ? "anthropic.messages.create" : "search_docs",
        type: i === 0 ? "agent" : llm ? "llm" : "tool",
        startTime: iso(i),
        input: { q: "where is my order 4471?", i },
        ...(llm ? { model: "claude-sonnet-5-5" } : {}),
      },
    });
    batch.push({
      type: "span-end",
      span: {
        id,
        traceId: t,
        endTime: iso(i + 40),
        output: { ok: true },
        ...(llm
          ? { model: "claude-sonnet-5-5", usage: { promptTokens: 900, completionTokens: 60 } }
          : {}),
      },
    });
  }
  return JSON.stringify({ batch });
}

const ch =
  spanStoreKind() === "clickhouse" ? createClickHouse(process.env.CLICKHOUSE_URL as string) : null;
const spanCount = async () => {
  if (!ch)
    return (
      (await db.select({ c: count() }).from(spans).where(eq(spans.projectId, project.id)))[0]?.c ??
      0
    );
  const rs = await ch.query({
    query: "SELECT uniqExact(span_id) AS c FROM spans WHERE project_id = {p:String}",
    query_params: { p: project.id },
    format: "JSONEachRow",
  });
  return Number((await rs.json<{ c: number }>())[0]?.c ?? 0);
};

const run = (opts: { duration: number; connections: number; overallRate?: number }) =>
  autocannon({
    url: `${INGEST}/v1/ingest`,
    method: "POST",
    ...opts,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    requests: [{ setupRequest: (req) => ({ ...req, body: body() }) }],
  });

const queue = createIngestQueue(process.env.REDIS_URL as string);
const backlog = async () => {
  const c = await queue.queue.getJobCounts("waiting", "active", "delayed", "prioritized");
  return Object.values(c).reduce((a, b) => a + b, 0);
};

try {
  console.log(
    `ingest bench → ${INGEST} (${SPANS_PER_REQUEST} spans/request, store: ${spanStoreKind()})\n`,
  );

  // Warm up (JIT, key cache, BullMQ scripts) so phase 1 measures steady state.
  await run({ duration: 2, connections: 4 });
  const steady = await run({
    duration: 10,
    connections: 4,
    overallRate: Math.max(1, Math.round(RATE / SPANS_PER_REQUEST)),
  });
  const max = await run({ duration: DURATION, connections: CONNECTIONS });

  const sent = (steady["2xx"] + max["2xx"]) * SPANS_PER_REQUEST; // warm-up not counted
  const t0 = Date.now();
  while ((await backlog()) > 0 && Date.now() - t0 < 300_000)
    await new Promise((r) => setTimeout(r, 200));
  const drainMs = Date.now() - t0;
  const stored = await spanCount();

  const maxRate = Math.round((max["2xx"] * SPANS_PER_REQUEST) / DURATION);
  const e2e = Math.round((max["2xx"] * SPANS_PER_REQUEST) / (DURATION + drainMs / 1000));
  const rows: Array<[string, string]> = [
    [`steady ${RATE} spans/s: p50 / p99`, `${steady.latency.p50} ms / ${steady.latency.p99} ms`],
    [`max (${CONNECTIONS} conns): p50 / p99`, `${max.latency.p50} ms / ${max.latency.p99} ms`],
    ["max accepted spans/sec", `${maxRate}`],
    ["non-2xx responses", `${steady.non2xx + max.non2xx}`],
    ["worker caught up after", `${(drainMs / 1000).toFixed(1)} s`],
    ["stored / accepted", `${stored} / ${sent}`],
    ["end-to-end spans/sec", `${e2e}`],
  ];
  for (const [k, v] of rows) console.log(`  ${k.padEnd(32)} ${v}`);
  const pass =
    steady.latency.p99 < 20 &&
    maxRate >= 1000 &&
    stored >= sent &&
    steady.non2xx + max.non2xx === 0;
  console.log(pass ? "\n  ✓ within budget" : "\n  ✗ over budget");
  process.exitCode = pass ? 0 : 1;
} finally {
  await db.delete(organizations).where(eq(organizations.id, org.id)); // cascades to project, key, spans
  if (ch) {
    for (const table of ["spans", "traces"])
      await ch.command({
        query: `DELETE FROM ${table} WHERE project_id = {p:String}`,
        query_params: { p: project.id },
      });
    await ch.close();
  }
  await queue.close();
  await client.end();
}
