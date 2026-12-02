import { type ClickHouseClient, createClient } from "@clickhouse/client";
import { CLICKHOUSE_MIGRATIONS } from "./schema.ts";

/** `CLICKHOUSE_URL` looks like http://user:password@host:8123/database */
export function createClickHouse(url: string): ClickHouseClient {
  return createClient({
    url,
    request_timeout: 30_000,
    compression: { request: false, response: true },
    clickhouse_settings: { output_format_json_quote_64bit_integers: 0 },
  });
}

/** Creates the database (if missing) and applies every DDL statement (idempotent). */
export async function migrateClickHouse(url: string) {
  const u = new URL(url);
  const database = u.pathname.slice(1) || "default";
  u.pathname = "/";
  const admin = createClickHouse(u.toString());
  try {
    await admin.command({ query: `CREATE DATABASE IF NOT EXISTS \`${database}\`` });
  } finally {
    await admin.close();
  }
  const ch = createClickHouse(url);
  try {
    for (const query of CLICKHOUSE_MIGRATIONS) await ch.command({ query });
  } finally {
    await ch.close();
  }
}
