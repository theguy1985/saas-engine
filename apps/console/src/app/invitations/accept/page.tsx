import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { FormAlert } from "@/components/auth/form-alert";
import { AcceptInvitationForm } from "@/components/invitations/accept-invitation-card";
import { RoleBadge } from "@/components/organizations/role-badge";
import { getAuthConfigurationState, getCurrentUser } from "@/lib/auth/server";
import { getInvitationPreview } from "@/lib/organizations/server";

export const dynamic = "force-dynamic";

interface AcceptInvitationPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AcceptInvitationPage({ searchParams }: AcceptInvitationPageProps) {
  const params = await searchParams;
  const rawToken = typeof params.token === "string" ? params.token : "";
  const { configured } = getAuthConfigurationState();
  const user = configured ? await getCurrentUser() : null;

  const nextReturnPath = rawToken
    ? `/invitations/accept?token=${encodeURIComponent(rawToken)}`
    : "/invitations/accept";

  if (!rawToken) {
    return (
      <AuthCard
        title="Invalid invitation"
        description="This invitation link is missing its verification token."
        supabaseConfigured={configured}
        footer={
          <Link
            href="/organizations"
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Go to Organizations
          </Link>
        }
      >
        <FormAlert
          variant="error"
          message="No invitation token was found in the URL. Open the complete link from your invitation email."
        />
      </AuthCard>
    );
  }

  if (!user) {
    return (
      <AuthCard
        title="Organization invitation"
        description="Sign in or create an account with your invited email address to inspect and accept this invitation."
        supabaseConfigured={configured}
      >
        <FormAlert
          variant="info"
          message="Authentication is required before accepting an organization invitation."
        />
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/auth/sign-in?next=${encodeURIComponent(nextReturnPath)}`}
            className="inline-flex flex-1 items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            Sign in to accept
          </Link>
          <Link
            href={`/auth/sign-up?next=${encodeURIComponent(nextReturnPath)}`}
            className="inline-flex flex-1 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-medium hover:bg-[var(--muted)]"
          >
            Create account
          </Link>
        </div>
      </AuthCard>
    );
  }

  const preview = await getInvitationPreview(rawToken);

  if (!preview.validFormat || !preview.found || !preview.emailMatches) {
    return (
      <AuthCard
        title="Invitation unavailable"
        description="We could not match this invitation to your account."
        supabaseConfigured={configured}
        footer={
          <Link
            href="/organizations"
            className="font-medium text-[var(--foreground)] underline underline-offset-4"
          >
            Back to Organizations
          </Link>
        }
      >
        <FormAlert
          variant="error"
          message="This invitation could not be found, has expired, or was issued for a different email address."
        />
      </AuthCard>
    );
  }

  const isPending = preview.effectiveStatus === "pending";

  return (
    <AuthCard
      title={`Join ${preview.organizationName ?? "organization"}`}
      description="Review the invitation details before joining this organization."
      supabaseConfigured={configured}
      footer={
        <Link
          href="/organizations"
          className="font-medium text-[var(--foreground)] underline underline-offset-4"
        >
          Back to Organizations
        </Link>
      }
    >
      <dl className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--background)] px-3.5 text-sm">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[var(--muted-foreground)]">Organization</dt>
          <dd className="font-medium">{preview.organizationName}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[var(--muted-foreground)]">Slug</dt>
          <dd className="font-mono text-xs">/{preview.organizationSlug}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[var(--muted-foreground)]">Invited Role</dt>
          <dd>{preview.role && <RoleBadge role={preview.role} />}</dd>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-[var(--muted-foreground)]">Signed in as</dt>
          <dd className="truncate font-mono text-xs">{user.email}</dd>
        </div>
      </dl>

      {isPending ? (
        <AcceptInvitationForm rawToken={rawToken} />
      ) : (
        <FormAlert
          variant="error"
          message={`This invitation is ${preview.effectiveStatus ?? "no longer valid"} and cannot be accepted.`}
        />
      )}
    </AuthCard>
  );
}
