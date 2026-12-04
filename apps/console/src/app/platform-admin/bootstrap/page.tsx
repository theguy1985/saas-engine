import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { BootstrapAdminForm } from "@/components/platform-admin/bootstrap-admin-form";
import { requirePlatformUser } from "@/lib/platform/contracts.server";
import { getBootstrapEligibilityForCurrentUser } from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

export default async function PlatformAdminBootstrapPage() {
  const user = await requirePlatformUser("/platform-admin/bootstrap");
  const eligibility = await getBootstrapEligibilityForCurrentUser();

  if (eligibility.configError) {
    return (
      <AdminAccessDenied
        title="Administrator bootstrap unavailable"
        message="Platform administrator bootstrap configuration is invalid or disabled."
      />
    );
  }

  if (!eligibility.eligible) {
    return (
      <AdminAccessDenied
        title="Platform administrator bootstrap denied"
        message={
          eligibility.reason === "revoked_record_exists"
            ? "This administrator record has been revoked and must be reactivated explicitly by an active super_admin."
            : "Your verified account is not eligible for platform administrator bootstrap."
        }
      />
    );
  }

  if (eligibility.reason === "already_active") {
    return (
      <div className="mx-auto max-w-lg space-y-4 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center">
        <ShieldCheck
          className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400"
          aria-hidden="true"
        />
        <h1 className="text-xl font-bold tracking-tight">Platform administrator already active</h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          Your database-backed administrator record is active. Open the internal operations console
          to manage catalog products and organization product access.
        </p>
        <div>
          <Link
            href="/platform-admin"
            className="inline-flex items-center justify-center rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
          >
            Open Platform Admin
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-6 rounded-lg border border-[var(--border)] bg-[var(--card)] p-6">
      <div className="space-y-2 border-b border-[var(--border)] pb-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
          Controlled Operator Provisioning
        </p>
        <h1 className="text-2xl font-bold tracking-tight">Bootstrap Platform Administrator</h1>
        <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">
          Your verified session ({user.email}) is eligible to provision an initial{" "}
          <code className="rounded bg-[var(--muted)] px-1 py-0.5 font-mono text-xs">
            super_admin
          </code>{" "}
          record backed by PostgreSQL.
        </p>
      </div>

      <BootstrapAdminForm />
    </div>
  );
}
