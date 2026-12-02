import { migrateClickHouse } from "../clickhouse/client.ts";
import { migrateDb } from "../migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
await migrateDb(url);
console.log("postgres migrations applied");
if (process.env.CLICKHOUSE_URL) {
  await migrateClickHouse(process.env.CLICKHOUSE_URL);
  console.log("clickhouse migrations applied");
}
