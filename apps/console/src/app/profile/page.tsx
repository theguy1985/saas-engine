import Link from "next/link";
import { ArrowLeft, User } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { ProfileForm } from "@/components/profiles/profile-form";
import { getCurrentUserProfile } from "@/lib/profiles/server";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const { user, profile } = await getCurrentUserProfile("/profile");

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Account Settings
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Profile</h1>
          </div>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Update your permitted profile fields. Identity, memberships, and roles are enforced by
          PostgreSQL Row-Level Security.
        </p>
      </header>

      {!profile && (
        <FormAlert
          variant="error"
          message="No profile row was found for your account. Contact an administrator if your initial profile provisioning failed."
        />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-labelledby="profile-form-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 lg:col-span-2"
        >
          <div className="mb-4 flex items-center gap-2 border-b border-[var(--border)] pb-3">
            <User className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden="true" />
            <h2 id="profile-form-heading" className="text-base font-semibold">
              Public Profile Details
            </h2>
          </div>

          <ProfileForm
            initialDisplayName={profile?.display_name ?? ""}
            initialAvatarUrl={profile?.avatar_url ?? ""}
            disabled={!profile}
          />
        </section>

        <section
          aria-labelledby="profile-metadata-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6"
        >
          <h2 id="profile-metadata-heading" className="text-base font-semibold">
            Read-Only Account Metadata
          </h2>
          <dl className="mt-4 divide-y divide-[var(--border)] text-sm">
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Email</dt>
              <dd className="mt-0.5 truncate font-mono text-xs">{user.email ?? "—"}</dd>
            </div>
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Profile ID</dt>
              <dd className="mt-0.5 truncate font-mono text-xs">{profile?.id ?? user.id}</dd>
            </div>
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Created</dt>
              <dd className="mt-0.5 font-mono text-xs">
                {profile ? new Date(profile.created_at).toISOString() : "—"}
              </dd>
            </div>
            <div className="py-2.5">
              <dt className="text-xs text-[var(--muted-foreground)]">Last Updated</dt>
              <dd className="mt-0.5 font-mono text-xs">
                {profile ? new Date(profile.updated_at).toISOString() : "—"}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
