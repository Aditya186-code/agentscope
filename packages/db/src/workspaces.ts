import { randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { memberships, organizations, projects } from "./schema.ts";

export interface UserProject {
  projectId: string;
  projectName: string;
  projectSlug: string;
  orgId: string;
  orgName: string;
}

function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 32) || "workspace"
  );
}

/**
 * Called right after sign-up. Gives the user somewhere to send traces:
 * - if `claimOrgSlug` names an org with no members (the seeded local dev org),
 *   the user becomes its owner, keeping existing traces and keys;
 * - otherwise a new org + "Default" project is created.
 * Idempotent: does nothing if the user already belongs to an org.
 */
export async function provisionWorkspace(
  db: Db,
  user: { id: string; name?: string | null; email: string },
  opts: { claimOrgSlug?: string } = {},
): Promise<{ orgId: string; claimed: boolean }> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ orgId: memberships.orgId })
      .from(memberships)
      .where(eq(memberships.userId, user.id))
      .limit(1);
    if (existing) return { orgId: existing.orgId, claimed: false };

    if (opts.claimOrgSlug) {
      const [org] = await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.slug, opts.claimOrgSlug))
        .for("update")
        .limit(1);
      if (org) {
        const [member] = await tx
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(eq(memberships.orgId, org.id))
          .limit(1);
        if (!member) {
          await tx.insert(memberships).values({ orgId: org.id, userId: user.id, role: "owner" });
          return { orgId: org.id, claimed: true };
        }
      }
    }

    const label = user.name?.trim() || user.email.split("@")[0] || "My";
    const [org] = await tx
      .insert(organizations)
      .values({
        name: `${label}'s workspace`,
        slug: `${slugify(label)}-${randomBytes(3).toString("hex")}`,
      })
      .returning({ id: organizations.id });
    if (!org) throw new Error("failed to create organization");
    await tx.insert(projects).values({ orgId: org.id, name: "Default", slug: "default" });
    await tx.insert(memberships).values({ orgId: org.id, userId: user.id, role: "owner" });
    return { orgId: org.id, claimed: false };
  });
}

/** Every project the user can see, oldest org/project first. */
export function listUserProjects(db: Db, userId: string): Promise<UserProject[]> {
  return db
    .select({
      projectId: projects.id,
      projectName: projects.name,
      projectSlug: projects.slug,
      orgId: organizations.id,
      orgName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .innerJoin(projects, eq(projects.orgId, organizations.id))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(organizations.createdAt), asc(projects.createdAt));
}

/** Creates a project in an org with a slug unique inside that org. */
export async function createProject(db: Db, orgId: string, name: string) {
  const clean = name.trim().slice(0, 64);
  if (!clean) throw new Error("Project name is required");
  const base = slugify(clean);
  for (let i = 0; i < 5; i++) {
    const slug = i === 0 ? base : `${base}-${randomBytes(2).toString("hex")}`;
    const [row] = await db
      .insert(projects)
      .values({ orgId, name: clean, slug })
      .onConflictDoNothing()
      .returning({ id: projects.id, name: projects.name, slug: projects.slug });
    if (row) return row;
  }
  throw new Error("Could not pick a unique project slug");
}
