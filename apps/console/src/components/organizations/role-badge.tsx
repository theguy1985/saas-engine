import type { InvitationStatus, OrganizationRole } from "@/lib/organizations/roles";
import { cn } from "@/lib/utils";

const ROLE_STYLES: Record<OrganizationRole, string> = {
  owner:
    "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200",
  admin:
    "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/70 dark:bg-sky-950/60 dark:text-sky-200",
  member:
    "border-slate-200 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200",
};

const INVITATION_STATUS_STYLES: Record<InvitationStatus, string> = {
  pending:
    "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200",
  accepted:
    "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200",
  revoked:
    "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200",
  expired:
    "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300",
};

export function RoleBadge({ role, className }: { role: OrganizationRole; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize",
        ROLE_STYLES[role],
        className,
      )}
    >
      {role}
    </span>
  );
}

export function InvitationStatusBadge({
  status,
  className,
}: {
  status: InvitationStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize",
        INVITATION_STATUS_STYLES[status],
        className,
      )}
    >
      {status}
    </span>
  );
}
