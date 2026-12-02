import postgres from "postgres";
import { migrateClickHouse } from "../src/clickhouse/client.ts";
import { migrateDb } from "../src/migrate.ts";
import { TEST_CLICKHOUSE_URL, TEST_DATABASE_URL } from "./env.ts";

export default async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const dbName = url.pathname.slice(1);
  url.pathname = "/postgres";
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    const exists = await admin`select 1 from pg_database where datname = ${dbName}`;
    if (exists.length === 0) await admin.unsafe(`create database "${dbName}"`);
  } catch (err) {
    throw new Error(`Postgres not reachable for tests — run \`pnpm infra:up\`. (${err})`);
  } finally {
    await admin.end();
  }
  await migrateDb(TEST_DATABASE_URL);
  await migrateClickHouse(TEST_CLICKHOUSE_URL).catch((err) => {
    throw new Error(`ClickHouse not reachable for tests — run \`pnpm infra:up\`. (${err})`);
  });
}
