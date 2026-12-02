import Link from "next/link";
import { ArrowLeft, Building2, Plus } from "lucide-react";
import { RoleBadge } from "@/components/organizations/role-badge";
import { CreateProjectForm } from "@/components/projects/create-project-form";
import { requireAuthenticatedUser } from "@/lib/auth/server";
import { getActiveOrganizationContext } from "@/lib/organizations/server";

export const dynamic = "force-dynamic";

export default async function NewProjectPage() {
  await requireAuthenticatedUser("/projects/new");
  const orgContext = await getActiveOrganizationContext();

  if (orgContext.status !== "resolved") {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <header className="space-y-2 border-b border-[var(--border)] pb-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Workspace Resources
          </p>
          <h1 className="text-2xl font-bold tracking-tight">Create project</h1>
        </header>

        <section
          data-testid="new-project-no-organization"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
        >
          <Building2
            className="mx-auto h-8 w-8 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold">No active organization selected</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            Projects must belong to an organization. Create or join an organization before creating
            a project.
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

  const { activeOrganization } = orgContext;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <header className="space-y-2 border-b border-[var(--border)] pb-5">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to projects</span>
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">Create project</h1>
          <RoleBadge role={activeOrganization.role} />
        </div>
        <p className="text-sm text-[var(--muted-foreground)]">
          This project will belong to{" "}
          <strong className="font-medium">{activeOrganization.name}</strong> (
          <span className="font-mono text-xs">/{activeOrganization.slug}</span>).
        </p>
      </header>

      <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
        <CreateProjectForm />
      </section>
    </div>
  );
}
