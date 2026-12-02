import { createClickHouse } from "../src/clickhouse/client.ts";
import { ClickHouseSpanStore } from "../src/clickhouse/store.ts";
import type { Db } from "../src/client.ts";
import { PostgresSpanStore, type SpanStore } from "../src/span-store.ts";
import { TEST_CLICKHOUSE_URL } from "./env.ts";

/** Every SpanStore test runs against both implementations. */
export function makeStores(db: Db) {
  const ch = createClickHouse(TEST_CLICKHOUSE_URL);
  const stores: Array<[string, SpanStore]> = [
    ["postgres", new PostgresSpanStore(db)],
    ["clickhouse", new ClickHouseSpanStore(ch)],
  ];
  return { stores, close: () => ch.close() };
}
