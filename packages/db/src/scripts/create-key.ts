import { createApiKey, findProjectBySlug } from "../api-keys.ts";
import { createDb } from "../client.ts";

/** Usage: pnpm db:create-key [orgSlug/projectSlug | projectSlug = default] [name=local] */
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const [slug = "default", name = "local"] = process.argv.slice(2);

const { db, client } = createDb(url, { max: 1 });
try {
  const project = await findProjectBySlug(db, slug);
  if (!project) throw new Error(`project '${slug}' not found — run \`pnpm db:seed\``);
  const { key, prefix } = await createApiKey(db, project.id, name);
  console.log(`\nAPI key for project '${slug}' (shown once — save it now):\n\n  ${key}\n`);
  console.log(`prefix: ${prefix}   add to .env:  AGENTSCOPE_API_KEY=${key}\n`);
} finally {
  await client.end();
}
