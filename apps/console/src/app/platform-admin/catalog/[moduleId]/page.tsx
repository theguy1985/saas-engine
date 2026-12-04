import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { CatalogProductForm } from "@/components/platform-admin/catalog-product-form";
import { listAdminCatalogState, requirePlatformAdmin } from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

interface PlatformAdminCatalogDetailPageProps {
  params: Promise<{ moduleId: string }>;
}

export default async function PlatformAdminCatalogDetailPage({
  params,
}: PlatformAdminCatalogDetailPageProps) {
  const { moduleId } = await params;
  const guard = await requirePlatformAdmin(`/platform-admin/catalog/${moduleId}`);
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const { commercialModules, catalogProducts } = await listAdminCatalogState();
  const targetModule = commercialModules.find((mod) => mod.id === moduleId);
  if (!targetModule) {
    notFound();
  }

  const catalogProduct = catalogProducts.find((item) => item.moduleId === moduleId) ?? null;
  const canEdit = guard.admin.adminRole === "super_admin";

  return (
    <div className="space-y-6">
      <PlatformAdminHeader
        title={`Catalog: ${catalogProduct?.name ?? targetModule.name}`}
        description={`Module ${targetModule.id} (${targetModule.baseRoute}) — distribution: ${targetModule.distribution}.`}
        role={guard.admin.adminRole}
        activeSection="catalog"
      />

      <Link
        href="/platform-admin/catalog"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Back to Catalog</span>
      </Link>

      <section className="max-w-2xl rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3 text-sm">
          <span className="text-[var(--muted-foreground)]">Current catalog status</span>
          <span className="font-mono text-xs font-medium uppercase">
            {catalogProduct?.status ?? "unpublished"}
          </span>
        </div>

        {canEdit ? (
          <CatalogProductForm
            moduleId={targetModule.id}
            initialName={catalogProduct?.name ?? targetModule.name}
            initialDescription={catalogProduct?.description ?? targetModule.description}
            currentStatus={catalogProduct?.status ?? null}
          />
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">
            Catalog publishing and retirement require the{" "}
            <span className="font-mono">super_admin</span> role.
          </p>
        )}
      </section>
    </div>
  );
}
