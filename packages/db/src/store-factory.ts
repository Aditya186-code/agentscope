import { createClickHouse } from "./clickhouse/client.ts";
import { ClickHouseSpanStore } from "./clickhouse/store.ts";
import type { Db } from "./client.ts";
import { PostgresSpanStore, type SpanStore } from "./span-store.ts";

export type SpanStoreKind = "clickhouse" | "postgres";

/**
 * ClickHouse when CLICKHOUSE_URL is set (unless SPAN_STORE=postgres), else Postgres.
 * Web and worker both call this, so they always agree.
 */
export function spanStoreKind(env: NodeJS.ProcessEnv = process.env): SpanStoreKind {
  if (env.SPAN_STORE === "postgres") return "postgres";
  return env.CLICKHOUSE_URL ? "clickhouse" : "postgres";
}

export function createSpanStore(db: Db, env: NodeJS.ProcessEnv = process.env): SpanStore {
  return spanStoreKind(env) === "clickhouse"
    ? new ClickHouseSpanStore(createClickHouse(env.CLICKHOUSE_URL as string))
    : new PostgresSpanStore(db);
}
