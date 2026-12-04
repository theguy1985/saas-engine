import { AdminAccessDenied } from "@/components/platform-admin/admin-access-denied";
import { PlatformAdminHeader } from "@/components/platform-admin/admin-header";
import { AdminManagementPanel } from "@/components/platform-admin/admin-management-panel";
import { listAdminAdministrators, requirePlatformAdminRole } from "@/lib/platform/admin.server";

export const dynamic = "force-dynamic";

export default async function PlatformAdminAdministratorsPage() {
  const guard = await requirePlatformAdminRole("super_admin", "/platform-admin/administrators");
  if (guard.status === "forbidden") {
    return (
      <AdminAccessDenied
        title="Super Admin permission required"
        message="Managing platform administrator accounts requires the active super_admin role."
      />
    );
  }

  const administrators = await listAdminAdministrators();

  return (
    <div className="space-y-8" data-testid="platform-admin-administrators">
      <PlatformAdminHeader
        title="Platform Administrators"
        description="Manage database-backed internal platform administrator accounts. Customer organization owners never receive platform administrator privileges automatically."
        role={guard.admin.adminRole}
        activeSection="administrators"
      />

      <AdminManagementPanel administrators={administrators} currentUserId={guard.user.id} />
    </div>
  );
}
