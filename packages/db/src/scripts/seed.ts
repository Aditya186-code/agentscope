import { createDb } from "../client.ts";
import { organizations, projects } from "../schema.ts";

/** Creates the local dev org + project. Safe to run repeatedly. */
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const { db, client } = createDb(url, { max: 1 });

const [org] = await db
  .insert(organizations)
  .values({ name: "Dev", slug: "dev" })
  .onConflictDoUpdate({ target: organizations.slug, set: { name: "Dev" } })
  .returning();
if (!org) throw new Error("failed to seed org");

const [project] = await db
  .insert(projects)
  .values({ orgId: org.id, name: "Default", slug: "default" })
  .onConflictDoUpdate({ target: [projects.orgId, projects.slug], set: { name: "Default" } })
  .returning();

console.log(`seeded org=${org.slug} project=${project?.slug} (${project?.id})`);
await client.end();
