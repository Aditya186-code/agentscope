import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./client.ts";

// Kept out of the package index: bundlers (Next.js) try to resolve this path as an asset.
const MIGRATIONS_DIR = new URL("../drizzle", import.meta.url).pathname;

export async function migrateDb(url: string) {
  const { db, client } = createDb(url, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await client.end();
  }
}
