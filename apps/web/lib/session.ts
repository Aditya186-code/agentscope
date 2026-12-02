import "server-only";
import { listUserProjects, type UserProject } from "@agentscope/db";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import { db } from "./server";

/** Remembers the selected project. Always validated against the user's memberships. */
export const PROJECT_COOKIE = "as_project";

/** The signed-in user, or null. Cached per request. */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

export interface AppContext {
  user: { id: string; name: string; email: string };
  project: UserProject;
  projects: UserProject[];
}

/** For pages: redirects to /login when signed out. */
export const requireContext = cache(async (): Promise<AppContext> => {
  const ctx = await getContext();
  if (!ctx) redirect("/login");
  return ctx;
});

/** For API routes: null when signed out or without a project. */
export const getContext = cache(async (): Promise<AppContext | null> => {
  const session = await getSession();
  if (!session) return null;
  const projects = await listUserProjects(db, session.user.id);
  const chosen = (await cookies()).get(PROJECT_COOKIE)?.value;
  const project = projects.find((p) => p.projectId === chosen) ?? projects[0];
  if (!project) return null;
  const { id, name, email } = session.user;
  return { user: { id, name, email }, project, projects };
});
