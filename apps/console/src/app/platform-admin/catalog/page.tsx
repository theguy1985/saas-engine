import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { FormAlert } from "@/components/auth/form-alert";
import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { listAdminCatalogState, requirePlatformAdmin } from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

export default async function PlatformAdminCatalogPage() {
  const guard = await requirePlatformAdmin("/platform-admin/catalog");
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const { catalogProducts, commercialModules, internalModules, consistencyIssues } =
    await listAdminCatalogState();
  const catalogByModuleId = new Map(catalogProducts.map((item) => [item.moduleId, item]));
  const canEditCatalog = guard.admin.adminRole === "super_admin";

  return (
    <div className="space-y-8" data-testid="platform-admin-catalog">
      <PlatformAdminHeader
        title="Product Catalog Management"
        description={
          canEditCatalog
            ? "Publish or retire installed commercial modules. Internal modules cannot be published as customer catalog products."
            : "Inspect commercial catalog state and consistency diagnostics (read-only for operators)."
        }
        role={guard.admin.adminRole}
        activeSection="catalog"
      />

      {consistencyIssues.length > 0 && (
        <div className="space-y-2" data-testid="catalog-consistency-issues">
          {consistencyIssues.map((issue) => (
            <FormAlert
              key={`${issue.moduleId}:${issue.reason}`}
              variant="error"
              message={issue.message}
            />
          ))}
        </div>
      )}

      <section className="space-y-4">
        <h2 className="text-base font-semibold">Installed Commercial Modules</h2>
        {commercialModules.length === 0 ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5 text-sm text-[var(--muted-foreground)]">
            No commercial modules are installed in this deployment registry.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {commercialModules.map((mod) => {
              const catalogEntry = catalogByModuleId.get(mod.id);
              return (
                <article
                  key={mod.id}
                  data-testid={`admin-catalog-module-${mod.id}`}
                  className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-semibold">
                          {catalogEntry?.name ?? mod.name}
                        </h3>
                        <p className="font-mono text-xs text-[var(--muted-foreground)]">
                          module: {mod.id} · deployment: {mod.status}
                        </p>
                      </div>
                      <span
                        data-testid={`admin-catalog-status-${mod.id}`}
                        className="rounded-full border border-[var(--border)] px-2.5 py-0.5 text-xs font-medium capitalize"
                      >
                        {catalogEntry?.status ?? "unpublished"}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--muted-foreground)]">
                      {catalogEntry?.description ?? mod.description}
                    </p>
                  </div>

                  <div className="mt-4 flex justify-end border-t border-[var(--border)] pt-3">
                    <Link
                      href={`/platform-admin/catalog/${mod.id}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--foreground)] hover:underline"
                    >
                      <span>{canEditCatalog ? "Manage lifecycle" : "View details"}</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5">
        <h2 className="text-sm font-semibold">
          Internal Reference Modules (Excluded from Catalog)
        </h2>
        <ul className="mt-3 space-y-2 text-xs text-[var(--muted-foreground)]">
          {internalModules.map((mod) => (
            <li key={mod.id} className="flex items-center justify-between gap-2">
              <span>
                <strong className="font-medium text-[var(--foreground)]">{mod.name}</strong> (
                <span className="font-mono">{mod.id}</span>)
              </span>
              <span className="rounded border border-[var(--border)] px-2 py-0.5">internal</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
