import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, Plus } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { RoleBadge } from "@/components/organizations/role-badge";
import { ProjectSettingsForm } from "@/components/projects/project-settings-form";
import { ProjectStatusBadge } from "@/components/projects/project-status-badge";
import { ProjectStatusControls } from "@/components/projects/project-status-controls";
import { ROLE_LABELS } from "@/lib/organizations/roles";
import { canArchiveProject } from "@/lib/projects/roles";
import { getActiveOrganizationProjectBySlug } from "@/lib/projects/server";

export const dynamic = "force-dynamic";

interface ProjectDetailPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStatusMessage(status: string | undefined, orgName: string): string | null {
  if (status === "created") {
    return `Project created in ${orgName}.`;
  }
  if (status === "updated") {
    return "Project details updated.";
  }
  return null;
}

export default async function ProjectDetailPage({ params, searchParams }: ProjectDetailPageProps) {
  const { slug } = await params;
  const query = await searchParams;
  const statusParam = typeof query.status === "string" ? query.status : undefined;

  const result = await getActiveOrganizationProjectBySlug(slug, `/projects/${slug}`);

  if (result.status === "no_organization") {
    return (
      <div className="space-y-6">
        <section
          data-testid="project-detail-no-organization"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
        >
          <Building2
            className="mx-auto h-8 w-8 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
          <h1 className="mt-3 text-lg font-semibold">No active organization selected</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            Create or join an organization to view organization-scoped projects.
          </p>
          <div className="mt-4">
            <Link
              href="/organizations/new"
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create organization</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  if (result.status === "not_found") {
    notFound();
  }

  const { activeOrganization, project, role } = result;
  const statusBanner = getStatusMessage(statusParam, activeOrganization.name);
  const canManageStatus = canArchiveProject(role);

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                {activeOrganization.name} / Project
              </p>
              <ProjectStatusBadge status={project.status} />
              <RoleBadge role={role} />
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">{project.name}</h1>
            <p className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
              /{project.slug}
            </p>
          </div>

          <Link
            href="/projects"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All Projects</span>
          </Link>
        </div>
      </header>

      {statusBanner && <FormAlert variant="success" message={statusBanner} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="project-overview-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
        >
          <h2 id="project-overview-heading" className="text-base font-semibold">
            Project Metadata
          </h2>
          <dl className="mt-4 divide-y divide-[var(--border)] text-sm">
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Organization</dt>
              <dd className="truncate font-medium">{activeOrganization.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Slug</dt>
              <dd className="truncate font-mono text-xs">/{project.slug}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Status</dt>
              <dd data-testid="project-detail-status">
                <ProjectStatusBadge status={project.status} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Your Role</dt>
              <dd className="text-xs font-medium">{ROLE_LABELS[role]}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Created</dt>
              <dd className="font-mono text-xs">
                {new Date(project.createdAt).toISOString().slice(0, 10)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Updated</dt>
              <dd className="font-mono text-xs">
                {new Date(project.updatedAt).toISOString().slice(0, 10)}
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="project-settings-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 lg:col-span-2"
        >
          <h2 id="project-settings-heading" className="text-base font-semibold">
            Project Details
          </h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            Organization members can update the project name, slug, and description.
          </p>
          <div className="mt-4">
            <ProjectSettingsForm
              key={project.id}
              projectId={project.id}
              initialName={project.name}
              initialSlug={project.slug}
              initialDescription={project.description}
            />
          </div>
        </section>
      </div>

      <section
        aria-labelledby="project-lifecycle-heading"
        className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
      >
        <h2 id="project-lifecycle-heading" className="text-base font-semibold">
          Project Lifecycle
        </h2>
        <div className="mt-3">
          <ProjectStatusControls
            key={project.id}
            projectId={project.id}
            currentStatus={project.status}
            canManageStatus={canManageStatus}
          />
        </div>
      </section>
    </div>
  );
}
