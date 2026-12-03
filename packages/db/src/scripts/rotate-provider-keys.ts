import { createDb } from "../client.ts";
import { rotateProviderKeys } from "../provider-keys.ts";

/**
 * Usage: set the NEW key in AGENTSCOPE_ENCRYPTION_KEY and the old one(s) in
 * AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS, then `pnpm db:rotate-provider-keys`.
 * Afterwards the previous keys can be removed.
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const { db, client } = createDb(url, { max: 1 });
try {
  const { rotated, failed } = await rotateProviderKeys(db);
  console.log(`re-encrypted ${rotated} provider key(s) with the current key`);
  if (failed.length) {
    console.error(
      `${failed.length} key(s) couldn't be decrypted with any configured key (re-enter them in Settings):`,
    );
    for (const f of failed) console.error(`  project ${f.projectId} (${f.provider})`);
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
