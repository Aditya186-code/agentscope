/**
 * One-time copy of spans from Postgres into ClickHouse, for installs that
 * recorded traces before ClickHouse was turned on. Safe to re-run: ClickHouse
 * merges rows per span, though trace totals (tokens/cost) would double count,
 * so run it once, before new traffic arrives.
 *
 *   pnpm db:backfill-clickhouse
 */
import type { IngestEvent } from "@agentscope/schema";
import { asc, sql } from "drizzle-orm";
import { createClickHouse, migrateClickHouse } from "../clickhouse/client.ts";
import { ClickHouseSpanStore } from "../clickhouse/store.ts";
import { createDb } from "../client.ts";
import { spans } from "../schema.ts";

const { DATABASE_URL, CLICKHOUSE_URL } = process.env;
if (!DATABASE_URL || !CLICKHOUSE_URL)
  throw new Error("DATABASE_URL and CLICKHOUSE_URL must be set");

await migrateClickHouse(CLICKHOUSE_URL);
const { db, client } = createDb(DATABASE_URL, { max: 1 });
const ch = createClickHouse(CLICKHOUSE_URL);
const store = new ClickHouseSpanStore(ch);

const iso = (d: Date | null) => (d ? d.toISOString() : undefined);
let after: [string, string] | null = null;
let total = 0;
for (;;) {
  const rows = await db
    .select()
    .from(spans)
    // Keyset pagination on the primary key (timestamps aren't unique).
    .where(
      after ? sql`(${spans.projectId}, ${spans.id}) > (${after[0]}::uuid, ${after[1]})` : undefined,
    )
    .orderBy(asc(spans.projectId), asc(spans.id))
    .limit(5000);
  if (rows.length === 0) break;
  const byProject = new Map<string, IngestEvent[]>();
  for (const r of rows) {
    const events = byProject.get(r.projectId) ?? [];
    if (r.startTime)
      events.push({
        type: "span-start",
        span: {
          id: r.id,
          traceId: r.traceId,
          parentId: r.parentId,
          name: r.name ?? "(unnamed)",
          type: r.type ?? "custom",
          startTime: iso(r.startTime) as string,
          input: r.input ?? undefined,
          model: r.model ?? undefined,
          provider: r.provider ?? undefined,
          sessionId: r.sessionId ?? undefined,
          userId: r.userId ?? undefined,
          tags: r.tags ?? [],
          attributes: r.attributes ?? {},
        },
      });
    if (r.endTime)
      events.push({
        type: "span-end",
        span: {
          id: r.id,
          traceId: r.traceId,
          endTime: iso(r.endTime) as string,
          output: r.output ?? undefined,
          status: r.status ?? "ok",
          errorMessage: r.errorMessage ?? undefined,
          model: r.model ?? undefined,
          usage:
            r.promptTokens == null && r.completionTokens == null
              ? undefined
              : {
                  promptTokens: r.promptTokens ?? 0,
                  completionTokens: r.completionTokens ?? 0,
                  cacheReadTokens: r.cacheReadTokens ?? 0,
                  cacheWriteTokens: r.cacheWriteTokens ?? 0,
                },
        },
      });
    byProject.set(r.projectId, events);
  }
  for (const [projectId, events] of byProject) await store.writeEvents(projectId, events);
  total += rows.length;
  const last = rows.at(-1);
  if (last) after = [last.projectId, last.id];
  console.log(`copied ${total} spans`);
}
console.log(`done: ${total} spans copied to ClickHouse`);
await ch.close();
await client.end();
