import Link from "next/link";
import { ArrowRight, Building2, LogOut, Plus, ShieldCheck, User } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { RoleBadge } from "@/components/organizations/role-badge";
import { signOutAction } from "@/lib/auth/actions";
import { getActiveOrganizationContext } from "@/lib/organizations/server";
import { getCurrentUserProfile } from "@/lib/profiles/server";

export const dynamic = "force-dynamic";

interface DashboardPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getStatusMessage(status: string | undefined): string | null {
  if (status === "email_confirmed") {
    return "Your email address has been confirmed and your session is active.";
  }
  if (status === "password_updated") {
    return "Your password has been updated.";
  }
  return null;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const params = await searchParams;
  const statusParam = typeof params.status === "string" ? params.status : undefined;
  const statusMessage = getStatusMessage(statusParam);

  const [{ user, profile }, activeOrganizationContext] = await Promise.all([
    getCurrentUserProfile("/dashboard"),
    getActiveOrganizationContext(),
  ]);
  const displayName = profile?.display_name ?? user.email ?? "Authenticated User";
  const activeOrganization = activeOrganizationContext.activeOrganization;

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Authenticated Workspace
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              Welcome, {displayName}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/organizations"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
            >
              <Building2 className="h-4 w-4" aria-hidden="true" />
              <span>Organizations</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              href="/profile"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-sm font-medium hover:bg-[var(--muted)]"
            >
              <User className="h-4 w-4" aria-hidden="true" />
              <span>Manage Profile</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <form action={signOutAction}>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3 py-1.5 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </form>
          </div>
        </div>
        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          This protected route is verified server-side via Supabase Auth and database Row-Level
          Security.
        </p>
      </header>

      {statusMessage && <FormAlert variant="success" message={statusMessage} />}

      {!profile && (
        <FormAlert
          variant="info"
          message="Your profile record is not available yet. Profile provisioning is handled automatically by the database trigger on user creation."
        />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="account-summary-heading"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
            <h2 id="account-summary-heading" className="text-base font-semibold">
              Verified Identity
            </h2>
          </div>

          <dl className="mt-4 divide-y divide-[var(--border)] text-sm">
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Email</dt>
              <dd className="truncate font-mono text-xs">{user.email ?? "—"}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">Display Name</dt>
              <dd className="truncate text-xs font-medium">{profile?.display_name ?? "Not set"}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--muted-foreground)]">User ID</dt>
              <dd className="truncate font-mono text-xs">{user.id}</dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="tenancy-scope-heading"
          data-testid="dashboard-active-organization"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden="true" />
              <h2 id="tenancy-scope-heading" className="text-base font-semibold">
                Active Organization
              </h2>
            </div>
            {activeOrganization && <RoleBadge role={activeOrganization.role} />}
          </div>

          {activeOrganization ? (
            <div className="mt-4 space-y-4">
              <dl className="divide-y divide-[var(--border)] text-sm">
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[var(--muted-foreground)]">Name</dt>
                  <dd
                    className="truncate font-medium text-[var(--foreground)]"
                    data-testid="dashboard-active-org-name"
                  >
                    {activeOrganization.name}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[var(--muted-foreground)]">Slug</dt>
                  <dd
                    className="truncate font-mono text-xs"
                    data-testid="dashboard-active-org-slug"
                  >
                    /{activeOrganization.slug}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[var(--muted-foreground)]">Memberships</dt>
                  <dd className="text-xs font-medium">
                    {activeOrganizationContext.organizations.length} organization
                    {activeOrganizationContext.organizations.length === 1 ? "" : "s"}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/projects"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
                >
                  <span>View projects</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <Link
                  href={`/organizations/${activeOrganization.slug}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
                >
                  <span>Workspace settings</span>
                </Link>
                <Link
                  href={`/organizations/${activeOrganization.slug}/members`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
                >
                  <span>Manage members</span>
                </Link>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-4">
              <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">
                You do not belong to an organization yet. Create an organization or open an
                invitation link to establish your active workspace context.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/organizations/new"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Create organization</span>
                </Link>
                <Link
                  href="/organizations"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
                >
                  <span>View organizations</span>
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
