import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { HealthDashboardPanel } from "@/components/platform-admin/health-dashboard-panel";
import {
  listAdminAuditEvents,
  listAdminCatalogState,
  listAdminOrganizations,
  requirePlatformAdmin,
} from "@/lib/platform/admin.server";
import { getPlatformOperationalHealth } from "@/lib/platform/operations.server";

export const dynamic = "force-dynamic";

interface PlatformAdminOverviewPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function PlatformAdminOverviewPage({
  searchParams,
}: PlatformAdminOverviewPageProps) {
  const guard = await requirePlatformAdmin("/platform-admin");
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const params = await searchParams;
  const statusParam = typeof params.status === "string" ? params.status : undefined;

  const [health, catalogState, organizations, auditEvents] = await Promise.all([
    getPlatformOperationalHealth(),
    listAdminCatalogState(),
    listAdminOrganizations(),
    listAdminAuditEvents(5),
  ]);

  const publishedCount = catalogState.catalogProducts.filter(
    (product) => product.status === "published",
  ).length;

  return (
    <div className="space-y-8" data-testid="platform-admin-overview">
      <PlatformAdminHeader
        title="Platform Operations Overview"
        description="Monitor platform readiness, manage commercial catalog lifecycle, administer customer organization product access, and inspect audit history."
        role={guard.admin.adminRole}
        activeSection="overview"
      />

      {statusParam === "bootstrapped" && (
        <FormAlert
          variant="success"
          message="Your database-backed platform administrator record has been provisioned."
        />
      )}

      {catalogState.consistencyIssues.length > 0 && (
        <FormAlert
          variant="error"
          message={`${catalogState.consistencyIssues.length} registry/catalog consistency issue(s) detected. Review Catalog or Diagnostics.`}
        />
      )}

      <HealthDashboardPanel health={health} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Commercial Modules</p>
          <p className="mt-1 text-2xl font-bold">{catalogState.commercialModules.length}</p>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Published Catalog Products</p>
          <p className="mt-1 text-2xl font-bold">{publishedCount}</p>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Customer Organizations</p>
          <p className="mt-1 text-2xl font-bold">{organizations.length}</p>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <p className="text-xs text-[var(--muted-foreground)]">Internal Modules</p>
          <p className="mt-1 text-2xl font-bold">{catalogState.internalModules.length}</p>
        </div>
      </div>

      <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Recent Administrative Audit Events</h2>
          <Link
            href="/platform-admin/audit"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--foreground)] hover:underline"
          >
            <span>View full trail</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        {auditEvents.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--muted-foreground)]">
            No audit events recorded yet.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border)] text-sm">
            {auditEvents.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div>
                  <span className="font-mono text-xs font-medium">{event.action}</span>
                  <span className="ml-2 text-xs text-[var(--muted-foreground)]">
                    {event.targetType}: {event.targetId}
                  </span>
                </div>
                <span className="font-mono text-xs text-[var(--muted-foreground)]">
                  {new Date(event.createdAt).toISOString().slice(0, 19).replace("T", " ")}Z
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
