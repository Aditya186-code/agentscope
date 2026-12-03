import { countOpenIssues } from "@agentscope/db";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/server";
import { requireContext } from "@/lib/session";
import { ThemeToggle } from "../theme-toggle";
import { Nav } from "./nav";
import { PaletteButton, PaletteHost } from "./palette/palette-host";
import { ProjectSwitcher } from "./project-switcher";
import { UserMenu } from "./user-menu";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, project, projects } = await requireContext();
  const slim = (p: typeof project) => ({
    projectId: p.projectId,
    projectName: p.projectName,
    orgName: p.orgName,
  });
  return (
    <>
      <header className="h-11 shrink-0 border-b border-line bg-surface flex items-center gap-2 px-4">
        <Link
          href="/traces"
          className="font-semibold tracking-tight text-[14px] flex items-center gap-2 shrink-0"
        >
          <span className="inline-block size-3 rounded-[3px] bg-accent" aria-hidden />
          <span className="hidden sm:inline">AgentScope</span>
        </Link>
        <span className="text-faint">/</span>
        <ProjectSwitcher current={slim(project)} projects={projects.map(slim)} />
        <Nav
          issuesBadge={
            // Streams in after the page: the count never delays navigation.
            <Suspense fallback={null}>
              <IssuesBadge projectId={project.projectId} />
            </Suspense>
          }
        />
        <span className="ml-auto" />
        <PaletteButton />
        <ThemeToggle className="ml-1" />
        <UserMenu name={user.name} email={user.email} />
      </header>
      <main className="flex-1 min-h-0 flex flex-col">{children}</main>
      <PaletteHost projects={projects.map(slim)} currentProjectId={project.projectId} />
    </>
  );
}

async function IssuesBadge({ projectId }: { projectId: string }) {
  const n = await countOpenIssues(db, projectId).catch(() => 0);
  if (n <= 0) return null;
  return (
    <span className="ml-1.5 px-1.5 rounded-full bg-error-soft text-error text-[11px] font-medium tabular">
      {n > 99 ? "99+" : n}
    </span>
  );
}
