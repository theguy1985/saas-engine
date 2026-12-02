import Link from "next/link";
import { ArrowRight, Building2, FolderKanban, Plus } from "lucide-react";
import { RoleBadge } from "@/components/organizations/role-badge";
import { ProjectStatusBadge } from "@/components/projects/project-status-badge";
import { parseProjectStatusFilter, type ProjectStatusFilter } from "@/lib/projects/roles";
import { listActiveOrganizationProjects } from "@/lib/projects/server";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface ProjectsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const FILTER_OPTIONS: ReadonlyArray<{ value: ProjectStatusFilter; label: string; href: string }> = [
  { value: "all", label: "All", href: "/projects" },
  { value: "active", label: "Active", href: "/projects?status=active" },
  { value: "archived", label: "Archived", href: "/projects?status=archived" },
];

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  const params = await searchParams;
  const rawStatus = typeof params.status === "string" ? params.status : undefined;
  const statusFilter = parseProjectStatusFilter(rawStatus);

  const result = await listActiveOrganizationProjects(statusFilter);

  if (result.status === "no_organization") {
    return (
      <div className="space-y-8">
        <header className="space-y-2 border-b border-[var(--border)] pb-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Workspace Resources
          </p>
          <h1 className="text-2xl font-bold tracking-tight">Projects</h1>
          <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
            Projects belong to an active organization and are isolated by PostgreSQL Row-Level
            Security.
          </p>
        </header>

        <section
          data-testid="projects-no-organization"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
        >
          <Building2
            className="mx-auto h-8 w-8 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold">No active organization selected</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            Create or join an organization first to create and manage projects inside an active
            workspace context.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link
              href="/organizations/new"
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create organization</span>
            </Link>
            <Link
              href="/organizations"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--muted)]"
            >
              <span>View organizations</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const { activeOrganization, projects } = result;

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Workspace Resources
              </p>
              <span
                data-testid="projects-active-org-name"
                className="font-mono text-xs text-[var(--muted-foreground)]"
              >
                {activeOrganization.name} (/{activeOrganization.slug})
              </span>
              <RoleBadge role={activeOrganization.role} />
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Projects</h1>
          </div>

          <Link
            href="/projects/new"
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3.5 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Create project</span>
          </Link>
        </div>

        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Showing projects for <strong className="font-medium">{activeOrganization.name}</strong>.
          Visibility and role permissions are enforced in PostgreSQL via Row-Level Security.
        </p>
      </header>

      <nav aria-label="Project status filter" className="flex flex-wrap items-center gap-2">
        {FILTER_OPTIONS.map((option) => {
          const isCurrent = statusFilter === option.value;
          return (
            <Link
              key={option.value}
              href={option.href}
              aria-current={isCurrent ? "page" : undefined}
              className={cn(
                "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                isCurrent
                  ? "border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]"
                  : "border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
              )}
            >
              {option.label}
            </Link>
          );
        })}
      </nav>

      {projects.length === 0 ? (
        <section
          data-testid="projects-empty-state"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
        >
          <FolderKanban
            className="mx-auto h-8 w-8 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold">
            {statusFilter === "archived"
              ? "No archived projects"
              : statusFilter === "active"
                ? "No active projects"
                : "No projects yet"}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            {statusFilter === "archived"
              ? `No projects have been archived in ${activeOrganization.name}.`
              : `Create your first project in ${activeOrganization.name} to establish an organization-scoped workspace resource.`}
          </p>
          {statusFilter !== "archived" && (
            <div className="mt-4">
              <Link
                href="/projects/new"
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create project</span>
              </Link>
            </div>
          )}
        </section>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2" data-testid="projects-list">
          {projects.map((project) => (
            <article
              key={project.id}
              data-testid={`project-card-${project.slug}`}
              className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--foreground)]">
                      {project.name}
                    </h2>
                    <p className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
                      /{project.slug}
                    </p>
                  </div>
                  <ProjectStatusBadge status={project.status} />
                </div>

                {project.description && (
                  <p className="line-clamp-2 text-sm text-[var(--muted-foreground)]">
                    {project.description}
                  </p>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs">
                <span className="font-mono text-[var(--muted-foreground)]">
                  Created {new Date(project.createdAt).toISOString().slice(0, 10)}
                </span>
                <Link
                  href={`/projects/${project.slug}`}
                  className="inline-flex items-center gap-1 font-medium text-[var(--foreground)] hover:underline"
                >
                  <span>Open</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
