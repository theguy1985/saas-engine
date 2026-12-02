import Link from "next/link";
import { ArrowRight, Building2, Plus } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { RoleBadge } from "@/components/organizations/role-badge";
import { getActiveOrganizationContext, listUserOrganizations } from "@/lib/organizations/server";

export const dynamic = "force-dynamic";

interface OrganizationsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStatusBanner(status: string | undefined): string | null {
  if (status === "deleted") {
    return "The organization has been permanently deleted.";
  }
  if (status === "left") {
    return "You have left the organization.";
  }
  return null;
}

export default async function OrganizationsPage({ searchParams }: OrganizationsPageProps) {
  const params = await searchParams;
  const statusParam = typeof params.status === "string" ? params.status : undefined;
  const statusBanner = getStatusBanner(statusParam);

  const [{ organizations }, activeContext] = await Promise.all([
    listUserOrganizations(),
    getActiveOrganizationContext(),
  ]);
  const activeOrganizationId = activeContext.activeOrganization?.id ?? null;

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Multi-Tenancy
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Organizations</h1>
          </div>
          <Link
            href="/organizations/new"
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3.5 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Create organization</span>
          </Link>
        </div>
        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Organizations you belong to. Membership visibility and tenant isolation are enforced in
          PostgreSQL via Row-Level Security.
        </p>
      </header>

      {statusBanner && <FormAlert variant="success" message={statusBanner} />}

      {organizations.length === 0 ? (
        <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center">
          <Building2
            className="mx-auto h-8 w-8 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold">No organizations yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            Create your first organization to manage members and invitations, or accept an
            invitation link sent to your email.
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
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {organizations.map((org) => (
            <article
              key={org.id}
              className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--foreground)]">{org.name}</h2>
                    <p className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
                      /{org.slug}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <RoleBadge role={org.role} />
                    {activeOrganizationId === org.id && (
                      <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                        Active
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs">
                <span className="font-mono text-[var(--muted-foreground)]">
                  Created {new Date(org.createdAt).toISOString().slice(0, 10)}
                </span>
                <div className="flex items-center gap-3">
                  <Link
                    href={`/organizations/${org.slug}/members`}
                    className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    Members
                  </Link>
                  <Link
                    href={`/organizations/${org.slug}`}
                    className="inline-flex items-center gap-1 font-medium text-[var(--foreground)] hover:underline"
                  >
                    <span>Open</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
