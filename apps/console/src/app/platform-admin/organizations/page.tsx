import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { listAdminOrganizations, requirePlatformAdmin } from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

interface PlatformAdminOrganizationsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function PlatformAdminOrganizationsPage({
  searchParams,
}: PlatformAdminOrganizationsPageProps) {
  const guard = await requirePlatformAdmin("/platform-admin/organizations");
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const params = await searchParams;
  const searchQuery = typeof params.q === "string" ? params.q.trim() : "";
  const organizations = await listAdminOrganizations(searchQuery);

  return (
    <div className="space-y-8" data-testid="platform-admin-organizations">
      <PlatformAdminHeader
        title="Organization Product Access"
        description="Look up customer organizations by name or slug to inspect or update their commercial product access without viewing tenant business records."
        role={guard.admin.adminRole}
        activeSection="organizations"
      />

      <form method="get" action="/platform-admin/organizations" className="flex max-w-md gap-2">
        <input
          type="search"
          name="q"
          defaultValue={searchQuery}
          placeholder="Filter by organization name or slug"
          aria-label="Filter organizations"
          className="flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
        />
        <button
          type="submit"
          className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
        >
          Search
        </button>
      </form>

      {organizations.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground)]">
          No customer organizations match your search.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--muted)]/50 text-xs text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Organization</th>
                <th className="px-4 py-2.5 font-medium">Slug</th>
                <th className="px-4 py-2.5 font-medium">Created</th>
                <th className="px-4 py-2.5 text-right font-medium">Access</th>
              </tr>
            </thead>
            <tbody>
              {organizations.map((org) => (
                <tr key={org.id} className="border-t border-[var(--border)]">
                  <td className="px-4 py-3 font-medium">{org.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                    /{org.slug}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                    {new Date(org.createdAt).toISOString().slice(0, 10)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/platform-admin/organizations/${org.id}`}
                      className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                    >
                      <span>Manage products</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
