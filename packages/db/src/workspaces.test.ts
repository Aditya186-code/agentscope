import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { findProjectBySlug } from "./api-keys.ts";
import { createDb } from "./client.ts";
import { organizations, projects, users } from "./schema.ts";
import { createProject, listUserProjects, provisionWorkspace } from "./workspaces.ts";

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());

async function makeUser(name = "Ada") {
  const id = crypto.randomUUID();
  const email = `${id}@test.local`;
  await db.insert(users).values({ id, name, email });
  return { id, name, email };
}

describe("provisionWorkspace", () => {
  it("creates an org + Default project for a new user, once", async () => {
    const user = await makeUser("Ada Lovelace");
    const first = await provisionWorkspace(db, user);
    const again = await provisionWorkspace(db, user);
    expect(again.orgId).toBe(first.orgId);

    const list = await listUserProjects(db, user.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ projectName: "Default", orgName: "Ada Lovelace's workspace" });
  });

  it("lets the first user claim an unowned seeded org, but not the second", async () => {
    const slug = `seed-${crypto.randomUUID()}`;
    const [org] = await db.insert(organizations).values({ name: "Dev", slug }).returning();
    if (!org) throw new Error("org");
    await db.insert(projects).values({ orgId: org.id, name: "Default", slug: "default" });

    const a = await makeUser("A");
    const b = await makeUser("B");
    expect(await provisionWorkspace(db, a, { claimOrgSlug: slug })).toEqual({
      orgId: org.id,
      claimed: true,
    });
    const second = await provisionWorkspace(db, b, { claimOrgSlug: slug });
    expect(second.claimed).toBe(false);
    expect(second.orgId).not.toBe(org.id);
  });

  it("returns no projects for a user with no memberships", async () => {
    const user = await makeUser();
    expect(await listUserProjects(db, user.id)).toEqual([]);
  });

  it("creates projects with unique slugs inside an org", async () => {
    const user = await makeUser("Proj");
    const { orgId } = await provisionWorkspace(db, user);
    const a = await createProject(db, orgId, "Support Bot");
    const b = await createProject(db, orgId, "Support Bot");
    expect(a.slug).toBe("support-bot");
    expect(b.slug).not.toBe(a.slug);
    expect((await listUserProjects(db, user.id)).map((p) => p.projectName)).toEqual([
      "Default",
      "Support Bot",
      "Support Bot",
    ]);
    await expect(createProject(db, orgId, "   ")).rejects.toThrow("required");
  });
});

describe("findProjectBySlug", () => {
  it("resolves org/project, and refuses an ambiguous bare slug", async () => {
    const a = await provisionWorkspace(db, await makeUser("A"));
    await provisionWorkspace(db, await makeUser("B"));
    const [org] = await db.select().from(organizations).where(eq(organizations.id, a.orgId));
    const p = await findProjectBySlug(db, `${org?.slug}/default`);
    expect(p?.orgId).toBe(a.orgId);
    await expect(findProjectBySlug(db, "default")).rejects.toThrow(/matches \d+ projects/);
    expect(await findProjectBySlug(db, `${org?.slug}/nope`)).toBeNull();
  });
});
