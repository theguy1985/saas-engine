import Link from "next/link";
import { ArrowRight, Building2, Package, Plus } from "lucide-react";
import { RoleBadge } from "@/components/organizations/role-badge";
import type { ProductAccessDecision } from "@/lib/platform/contracts";
import { listCustomerProductCatalog } from "@/lib/platform/contracts.server";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

function getAvailabilityBadge(decision: ProductAccessDecision): {
  label: string;
  className: string;
  hint: string;
} {
  if (decision.allowed) {
    return {
      label: "Enabled",
      className:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300",
      hint: "This product is enabled for your active organization.",
    };
  }

  switch (decision.reason) {
    case "product_suspended":
      return {
        label: "Suspended",
        className:
          "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300",
        hint: "Access for the active organization is currently suspended.",
      };
    case "product_revoked":
      return {
        label: "Revoked",
        className:
          "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300",
        hint: "Access for the active organization has been revoked.",
      };
    case "organization_membership_required":
      return {
        label: "Organization Required",
        className:
          "border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200",
        hint: "Select or create an active organization to check organization availability.",
      };
    default:
      return {
        label: "Not Enabled",
        className:
          "border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200",
        hint: "Access has not been enabled for your active organization yet.",
      };
  }
}

export default async function ProductCatalogPage() {
  const { activeOrganization, products } = await listCustomerProductCatalog();

  return (
    <div className="space-y-8">
      <header className="space-y-2 border-b border-[var(--border)] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                Platform Offering
              </p>
              {activeOrganization && (
                <>
                  <span className="font-mono text-xs text-[var(--muted-foreground)]">
                    {activeOrganization.name} (/{activeOrganization.slug})
                  </span>
                  <RoleBadge role={activeOrganization.role} />
                </>
              )}
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">Product Catalog</h1>
          </div>
        </div>

        <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">
          Published commercial products offered by the platform and their availability status for
          your active organization. Internal workspace modules operate outside the commercial
          catalog.
        </p>
      </header>

      {!activeOrganization && (
        <section
          data-testid="catalog-no-organization"
          className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dashed border-[var(--border)] bg-[var(--card)] p-4 text-sm"
        >
          <div className="flex items-start gap-3">
            <Building2
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--muted-foreground)]"
              aria-hidden="true"
            />
            <div>
              <p className="font-medium text-[var(--foreground)]">
                No active organization selected
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                Product availability belongs to organizations. Create or join an organization to see
                which products are enabled for your workspace.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/organizations/new"
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create organization</span>
            </Link>
            <Link
              href="/organizations"
              className="inline-flex items-center rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
            >
              View organizations
            </Link>
          </div>
        </section>
      )}

      {products.length === 0 ? (
        <section
          data-testid="catalog-empty-state"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center"
        >
          <Package className="mx-auto h-8 w-8 text-[var(--muted-foreground)]" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold">No commercial products published yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--muted-foreground)]">
            Published commercial platform products will appear here once catalog offerings are
            available for customer organizations.
          </p>
        </section>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2" data-testid="catalog-products-list">
          {products.map((product) => {
            const badge = getAvailabilityBadge(product.decision);
            return (
              <article
                key={product.id}
                data-testid={`catalog-product-${product.moduleId}`}
                className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--card)] p-5"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-[var(--foreground)]">
                        {product.name}
                      </h2>
                      <p className="mt-0.5 font-mono text-xs text-[var(--muted-foreground)]">
                        {product.moduleId}
                      </p>
                    </div>
                    <span
                      data-testid={`catalog-status-${product.moduleId}`}
                      className={cn(
                        "inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
                        badge.className,
                      )}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {product.description && (
                    <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">
                      {product.description}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs">
                  <span className="text-[var(--muted-foreground)]">{badge.hint}</span>
                  {product.decision.allowed && (
                    <Link
                      href={product.baseRoute}
                      className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--foreground)] hover:underline"
                    >
                      <span>Open product</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
