import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { OrgAccessControls } from "@/components/platform-admin/org-access-controls";
import {
  getAdminOrganizationProductAccess,
  listAdminCatalogState,
  listAdminOrganizations,
  requirePlatformAdmin,
} from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

interface PlatformAdminOrganizationDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function PlatformAdminOrganizationDetailPage({
  params,
}: PlatformAdminOrganizationDetailPageProps) {
  const { id } = await params;
  const guard = await requirePlatformAdmin(`/platform-admin/organizations/${id}`);
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const [organizations, accessRows, catalogState] = await Promise.all([
    listAdminOrganizations(),
    getAdminOrganizationProductAccess(id),
    listAdminCatalogState(),
  ]);

  const targetOrganization = organizations.find((org) => org.id === id);
  if (!targetOrganization) {
    notFound();
  }

  const accessByProductId = new Map(accessRows.map((row) => [row.productId, row]));
  const commercialById = new Set(catalogState.commercialModules.map((mod) => mod.id));
  const eligibleProducts = catalogState.catalogProducts.filter(
    (product) =>
      commercialById.has(product.moduleId) &&
      (product.status === "published" || accessByProductId.has(product.id)),
  );

  return (
    <div className="space-y-6" data-testid="platform-admin-org-detail">
      <PlatformAdminHeader
        title={`Tenant Access: ${targetOrganization.name}`}
        description={`Manage operational commercial product access for /${targetOrganization.slug}. Customer workspace resources remain isolated.`}
        role={guard.admin.adminRole}
        activeSection="organizations"
      />

      <Link
        href="/platform-admin/organizations"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Organizations</span>
      </Link>

      {eligibleProducts.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground)]">
          No published commercial products are currently available in the catalog. Publish a
          commercial product first to grant organization access.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {eligibleProducts.map((product) => {
            const existingAccess = accessByProductId.get(product.id);
            return (
              <OrgAccessControls
                key={product.id}
                organizationId={targetOrganization.id}
                productId={product.id}
                productName={product.name}
                moduleId={product.moduleId}
                productStatus={product.status}
                currentAccessStatus={existingAccess?.status ?? null}
                enabledAt={existingAccess?.enabledAt ?? null}
                suspendedAt={existingAccess?.suspendedAt ?? null}
                revokedAt={existingAccess?.revokedAt ?? null}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
