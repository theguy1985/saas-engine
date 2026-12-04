import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { listAdminAuditEvents, requirePlatformAdmin } from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

export default async function PlatformAdminAuditPage() {
  const guard = await requirePlatformAdmin("/platform-admin/audit");
  if (guard.status === "forbidden") {
    return <AdminAccessDenied />;
  }

  const auditEvents = await listAdminAuditEvents(100);

  return (
    <div className="space-y-8" data-testid="platform-admin-audit">
      <PlatformAdminHeader
        title="Administrative Audit Trail"
        description="Append-only record of platform catalog, organization access, and administrator lifecycle events."
        role={guard.admin.adminRole}
        activeSection="audit"
      />

      {auditEvents.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-sm text-[var(--muted-foreground)]">
          No audit events have been recorded yet.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--muted)]/50 text-xs text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Timestamp (UTC)</th>
                <th className="px-4 py-2.5 font-medium">Action</th>
                <th className="px-4 py-2.5 font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium">Actor</th>
                <th className="px-4 py-2.5 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {auditEvents.map((event) => (
                <tr key={event.id} className="border-t border-[var(--border)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                    {new Date(event.createdAt).toISOString().slice(0, 19).replace("T", " ")}Z
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs font-medium">{event.action}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                    {event.targetType}: {event.targetId}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                    {event.actorUserId ?? "system"}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--muted-foreground)]">
                    {JSON.stringify(event.metadata)}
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
