import Link from "next/link";
import { PLATFORM_ADMIN_ROLE_LABELS } from "@/lib/platform/admin-permissions";
import type { PlatformAdminRole } from "@/lib/platform/contracts";
import { cn } from "@/lib/utils";

interface PlatformAdminHeaderProps {
  title: string;
  description: string;
  role: PlatformAdminRole;
  activeSection:
    "overview" | "diagnostics" | "catalog" | "organizations" | "administrators" | "audit";
}

export function PlatformAdminHeader({
  title,
  description,
  role,
  activeSection,
}: PlatformAdminHeaderProps) {
  const links = [
    { id: "overview" as const, href: "/platform-admin", label: "Overview" },
    { id: "diagnostics" as const, href: "/platform-admin/diagnostics", label: "Diagnostics" },
    { id: "catalog" as const, href: "/platform-admin/catalog", label: "Catalog" },
    {
      id: "organizations" as const,
      href: "/platform-admin/organizations",
      label: "Tenant Access",
    },
    ...(role === "super_admin"
      ? [
          {
            id: "administrators" as const,
            href: "/platform-admin/administrators",
            label: "Administrators",
          },
        ]
      : []),
    { id: "audit" as const, href: "/platform-admin/audit", label: "Audit Trail" },
  ];

  return (
    <header className="space-y-4 border-b border-[var(--border)] pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Internal Platform Operations
            </p>
            <span
              data-testid="platform-admin-role-badge"
              className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800 dark:border-indigo-900/70 dark:bg-indigo-950/60 dark:text-indigo-200"
            >
              {PLATFORM_ADMIN_ROLE_LABELS[role]}
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">{title}</h1>
        </div>
      </div>

      <p className="max-w-2xl text-sm text-[var(--muted-foreground)]">{description}</p>

      <nav aria-label="Platform administration sections" className="flex flex-wrap gap-2">
        {links.map((item) => {
          const isCurrent = activeSection === item.id;
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={isCurrent ? "page" : undefined}
              className={cn(
                "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                isCurrent
                  ? "border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]"
                  : "border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
