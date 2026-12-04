/**
 * Fills the `component` column (skill / sub-agent / MCP server / tool) for spans recorded
 * before it existed, in Postgres and, when CLICKHOUSE_URL is set, ClickHouse. Safe to re-run:
 * it only touches spans whose component is still empty.
 *
 *   pnpm db:backfill-components
 */
import { and, asc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { createClickHouse } from "../clickhouse/client.ts";
import { createDb } from "../client.ts";
import { componentOf } from "../components.ts";
import { spans } from "../schema.ts";

const { DATABASE_URL, CLICKHOUSE_URL } = process.env;
if (!DATABASE_URL) throw new Error("DATABASE_URL must be set");

const BATCH = 5000;
const { db, client } = createDb(DATABASE_URL, { max: 1 });

type PgRow = Pick<
  typeof spans.$inferSelect,
  "projectId" | "id" | "parentId" | "name" | "type" | "attributes"
>;

// ── Postgres ──
let pg = 0;
let after: [string, string] | null = null;
for (;;) {
  const rows: PgRow[] = await db
    .select({
      projectId: spans.projectId,
      id: spans.id,
      parentId: spans.parentId,
      name: spans.name,
      type: spans.type,
      attributes: spans.attributes,
    })
    .from(spans)
    .where(
      and(
        isNull(spans.component),
        isNotNull(spans.parentId),
        ne(spans.type, "llm"),
        after
          ? sql`(${spans.projectId}, ${spans.id}) > (${after[0]}::uuid, ${after[1]})`
          : undefined,
      ),
    )
    .orderBy(asc(spans.projectId), asc(spans.id))
    .limit(BATCH);
  if (rows.length === 0) break;
  for (const r of rows) {
    const component = componentOf(r);
    if (!component) continue;
    await db
      .update(spans)
      .set({ component })
      .where(and(eq(spans.projectId, r.projectId), eq(spans.id, r.id)));
    pg++;
  }
  const last: PgRow | undefined = rows[rows.length - 1];
  if (!last) break;
  after = [last.projectId, last.id];
}
console.log(`postgres: ${pg} spans`);
await client.end();

// ── ClickHouse: insert component rows; anyLast merges them into the span. They repeat the
// span's parent and start time so window filters see them, and a non-null parent keeps
// traces_mv from treating them as a run's root.
if (CLICKHOUSE_URL) {
  const ch = createClickHouse(CLICKHOUSE_URL);
  const now = new Date().toISOString().replace("T", " ").replace("Z", "");
  let n = 0;
  let cursor = ["", "", ""];
  for (;;) {
    const rows = await ch
      .query({
        query: `SELECT project_id, trace_id, span_id, anyLast(parent_id) AS parent_id,
            anyLast(name) AS name, anyLast(type) AS type, anyLast(attributes) AS attributes,
            anyLast(start_time) AS start_time
          FROM spans
          WHERE (project_id, trace_id, span_id) > ({p:String}, {t:String}, {s:String})
          GROUP BY project_id, trace_id, span_id
          HAVING anyLast(component) IS NULL AND parent_id IS NOT NULL AND start_time IS NOT NULL
            AND ifNull(type, '') != 'llm'
          ORDER BY project_id, trace_id, span_id
          LIMIT ${BATCH}`,
        query_params: { p: cursor[0], t: cursor[1], s: cursor[2] },
        format: "JSONEachRow",
      })
      .then((r) =>
        r.json<{
          project_id: string;
          trace_id: string;
          span_id: string;
          parent_id: string | null;
          name: string | null;
          type: string | null;
          attributes: string | null;
          start_time: string;
        }>(),
      );
    if (rows.length === 0) break;
    const values = rows.flatMap((r) => {
      let attributes: Record<string, string> = {};
      try {
        attributes = r.attributes ? JSON.parse(r.attributes) : {};
      } catch {}
      const component = componentOf({
        parentId: r.parent_id,
        name: r.name,
        type: r.type,
        attributes,
      });
      return component
        ? [
            {
              project_id: r.project_id,
              trace_id: r.trace_id,
              span_id: r.span_id,
              parent_id: r.parent_id,
              start_time: r.start_time,
              component,
              tags: [],
              created_at: now,
            },
          ]
        : [];
    });
    if (values.length) await ch.insert({ table: "spans", values, format: "JSONEachRow" });
    n += values.length;
    const last = rows[rows.length - 1];
    if (!last) break;
    cursor = [last.project_id, last.trace_id, last.span_id];
  }
  console.log(`clickhouse: ${n} spans`);
  await ch.close();
}
