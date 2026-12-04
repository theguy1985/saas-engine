import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Users } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { DeleteOrganizationForm } from "@/components/organizations/delete-organization-form";
import { LeaveOrganizationButton } from "@/components/organizations/leave-organization-button";
import { OrganizationSettingsForm } from "@/components/organizations/organization-settings-form";
import { RoleBadge } from "@/components/organizations/role-badge";
import { canDeleteOrganization, canUpdateOrganization } from "@/lib/organizations/roles";
import { getOrganizationBySlug } from "@/lib/organizations/server";

export const dynamic = "force-dynamic";

interface OrganizationDetailPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStatusMessage(status: string | undefined): string | null {
  if (status === "joined") {
    return "You have joined this organization.";
  }
  if (status === "updated") {
    return "Organization details updated.";
  }
  return null;
}

export default async function OrganizationDetailPage({
  params,
  searchParams,
}: OrganizationDetailPageProps) {
  const { slug } = await params;
  const query = await searchParams;
  const statusParam = typeof query.status === "string" ? query.status : undefined;
  const statusBanner = getStatusMessage(statusParam);

  const { organization } = await getOrganizationBySlug(slug, `/organizations/${slug}`);
  if (!organization) {
    notFound();
  }

  const allowEdit = canUpdateOrganization(organization.role);
  const allowDelete = canDeleteOrganization(organization.role);

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Organization
              </p>
              <RoleBadge role={organization.role} />
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">{organization.name}</h1>
            <p className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
              /{organization.slug}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/organizations"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>All Organizations</span>
            </Link>
            <Link
              href={`/organizations/${organization.slug}/members`}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3.5 py-1.5 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>Members &amp; Invitations</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href={`/organizations/${organization.slug}/subscriptions`}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3.5 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
            >
              <span>Subscriptions</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {statusBanner && <FormAlert variant="success" message={statusBanner} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="org-overview-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
        >
          <h2 id="org-overview-heading" className="text-base font-semibold">
            Organization Metadata
          </h2>
          <dl className="mt-4 divide-y divide-[var(--border)] text-sm">
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Organization ID</dt>
              <dd className="mt-0.5 truncate font-mono text-xs">{organization.id}</dd>
            </div>
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Slug</dt>
              <dd className="mt-0.5 font-mono text-xs">{organization.slug}</dd>
            </div>
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Your Role</dt>
              <dd className="mt-1">
                <RoleBadge role={organization.role} />
              </dd>
            </div>
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Created</dt>
              <dd className="mt-0.5 font-mono text-xs">
                {new Date(organization.createdAt).toISOString().slice(0, 10)}
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="org-settings-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 lg:col-span-2"
        >
          <h2 id="org-settings-heading" className="text-base font-semibold">
            Organization Settings
          </h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            {allowEdit
              ? "Owners and admins can update the organization's name and slug."
              : "Only organization owners and admins can edit organization details."}
          </p>

          <div className="mt-4">
            {allowEdit ? (
              <OrganizationSettingsForm
                organizationId={organization.id}
                initialName={organization.name}
                initialSlug={organization.slug}
              />
            ) : (
              <FormAlert
                variant="info"
                message="You hold the member role and have read-only access to organization settings."
              />
            )}
          </div>
        </section>
      </div>

      <section
        aria-labelledby="org-membership-actions-heading"
        className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
      >
        <h2 id="org-membership-actions-heading" className="text-base font-semibold">
          Membership &amp; Lifecycle Actions
        </h2>
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm font-medium">Leave organization</p>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              Voluntarily remove your membership. Last-owner protection prevents leaving if you are
              the sole owner.
            </p>
            <div className="mt-3">
              <LeaveOrganizationButton
                organizationId={organization.id}
                organizationSlug={organization.slug}
              />
            </div>
          </div>

          {allowDelete && (
            <div className="border-t border-[var(--border)] pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
              <p className="text-sm font-medium text-rose-700 dark:text-rose-300">
                Delete organization
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Only an owner can permanently delete this organization.
              </p>
              <div className="mt-3">
                <DeleteOrganizationForm
                  organizationId={organization.id}
                  organizationSlug={organization.slug}
                />
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
