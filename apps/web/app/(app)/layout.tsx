import { countOpenIssues } from "@agentscope/db";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { Count } from "@/components/ui";
import { ENV_COOKIE, parseEnv } from "@/lib/env";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { EnvSwitch } from "./env-switch";
import { PaletteHost } from "./palette/palette-host";
import { ProjectSwitcher } from "./project-switcher";
import { ShortcutsHost } from "./shortcuts";
import { Sidebar } from "./sidebar";
import { UserMenu } from "./user-menu";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ user, project, projects }, jar] = await Promise.all([requireContext(), cookies()]);
  const slim = (p: typeof project) => ({
    projectId: p.projectId,
    projectName: p.projectName,
    orgName: p.orgName,
  });
  return (
    <div className="h-dvh flex flex-col md:flex-row">
      <Sidebar
        collapsed={jar.get("as_sidebar")?.value === "collapsed"}
        projectSwitcher={<ProjectSwitcher current={slim(project)} projects={projects.map(slim)} />}
        envSwitch={<EnvSwitch env={parseEnv(jar.get(ENV_COOKIE)?.value)} />}
        issuesBadge={
          // Streams in after the page: the count never delays navigation.
          <Suspense fallback={null}>
            <IssuesBadge projectId={project.projectId} />
          </Suspense>
        }
        userMenu={<UserMenu name={user.name} email={user.email} />}
      />
      <main className="flex-1 min-w-0 min-h-0 flex flex-col">{children}</main>
      <PaletteHost projects={projects.map(slim)} currentProjectId={project.projectId} />
      <ShortcutsHost />
    </div>
  );
}

async function IssuesBadge({ projectId }: { projectId: string }) {
  const n = await countOpenIssues(db, projectId).catch(() => 0);
  if (n <= 0) return null;
  return <Count n={n > 99 ? "99+" : n} tone="error" />;
}
