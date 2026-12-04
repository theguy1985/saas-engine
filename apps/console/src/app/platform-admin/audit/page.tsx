import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { AuditViewerPanel } from "@/components/platform-admin/audit-viewer-panel";
import { requirePlatformAdmin } from "@/lib/platform/admin.server";
import { parseAuditFilterParams } from "@/lib/platform/operations";
import { queryPlatformAuditEvents } from "@/lib/platform/operations.server";

export const dynamic = "force-dynamic";

interface PlatformAdminAuditPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function PlatformAdminAuditPage({
  searchParams,
}: PlatformAdminAuditPageProps) {
  const guard = await requirePlatformAdmin("/platform-admin/audit");
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const params = await searchParams;
  const parsed = parseAuditFilterParams(params);
  const result = await queryPlatformAuditEvents(parsed.filters);

  return (
    <div className="space-y-8" data-testid="platform-admin-audit">
      <PlatformAdminHeader
        title="Administrative Audit Trail"
        description="Inspect paginated, append-only records of platform catalog, organization access, administrator lifecycle, and denied security attempts."
        role={guard.admin.adminRole}
        activeSection="audit"
      />

      <AuditViewerPanel
        filters={parsed.filters}
        filterValidationError={parsed.validationError}
        result={result}
      />
    </div>
  );
}
