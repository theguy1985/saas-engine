import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { InviteMemberForm } from "@/components/organizations/invite-member-form";
import { MemberManagementPanel } from "@/components/organizations/member-management-panel";
import { PendingInvitationsList } from "@/components/organizations/pending-invitations-list";
import { RoleBadge } from "@/components/organizations/role-badge";
import { canInviteMembers } from "@/lib/organizations/roles";
import {
  getOrganizationBySlug,
  getOrganizationMembers,
  listOrganizationInvitations,
} from "@/lib/organizations/server";

export const dynamic = "force-dynamic";

interface OrganizationMembersPageProps {
  params: Promise<{ slug: string }>;
}

export default async function OrganizationMembersPage({ params }: OrganizationMembersPageProps) {
  const { slug } = await params;
  const { user, organization } = await getOrganizationBySlug(
    slug,
    `/organizations/${slug}/members`,
  );

  if (!organization) {
    notFound();
  }

  const allowInvites = canInviteMembers(organization.role);
  const [members, invitations] = await Promise.all([
    getOrganizationMembers(organization.id),
    allowInvites ? listOrganizationInvitations(organization.id) : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                {organization.name}
              </p>
              <RoleBadge role={organization.role} />
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Members &amp; Invitations</h1>
          </div>

          <Link
            href={`/organizations/${organization.slug}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to {organization.name}</span>
          </Link>
        </div>
        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Member roles, invitation permissions, and last-owner safeguards are enforced directly by
          PostgreSQL RLS and database functions.
        </p>
      </header>

      <section aria-labelledby="members-heading" className="space-y-4">
        <h2 id="members-heading" className="text-lg font-semibold">
          Members ({members.length})
        </h2>
        <MemberManagementPanel
          organizationId={organization.id}
          organizationSlug={organization.slug}
          currentUserId={user.id}
          actorRole={organization.role}
          members={members}
        />
      </section>

      {allowInvites && (
        <>
          <section
            aria-labelledby="invite-member-heading"
            className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
          >
            <h2 id="invite-member-heading" className="text-lg font-semibold">
              Invite Member
            </h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              {organization.role === "owner"
                ? "Owners can invite admins or ordinary members."
                : "Admins can invite ordinary members only."}
            </p>
            <div className="mt-4">
              <InviteMemberForm
                organizationId={organization.id}
                organizationSlug={organization.slug}
                actorRole={organization.role}
              />
            </div>
          </section>

          <section aria-labelledby="invitations-heading" className="space-y-4">
            <h2 id="invitations-heading" className="text-lg font-semibold">
              Invitations ({invitations.length})
            </h2>
            <PendingInvitationsList
              organizationId={organization.id}
              organizationSlug={organization.slug}
              actorRole={organization.role}
              invitations={invitations}
            />
          </section>
        </>
      )}
    </div>
  );
}
