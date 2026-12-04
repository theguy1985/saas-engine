import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { DiagnosticsPanel } from "@/components/platform-admin/diagnostics-panel";
import { requirePlatformAdmin } from "@/lib/platform/admin.server";
import { getPlatformRegistryDiagnostics } from "@/lib/platform/operations.server";

export const dynamic = "force-dynamic";

export default async function PlatformAdminDiagnosticsPage() {
  const guard = await requirePlatformAdmin("/platform-admin/diagnostics");
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const diagnostics = await getPlatformRegistryDiagnostics();

  return (
    <div className="space-y-8" data-testid="platform-admin-diagnostics">
      <PlatformAdminHeader
        title="Product Registry & Catalog Diagnostics"
        description="Inspect installed deployment modules, registry activation state, catalog publication, and aggregate tenant adoption without exposing customer workspace data."
        role={guard.admin.adminRole}
        activeSection="diagnostics"
      />

      <DiagnosticsPanel checked={diagnostics.checked} report={diagnostics.report} />
    </div>
  );
}
