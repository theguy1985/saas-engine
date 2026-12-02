"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Boxes,
  Building2,
  FolderKanban,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  User,
  UserPlus,
  X,
} from "lucide-react";
import { OrganizationSwitcher } from "@/components/organizations/organization-switcher";
import { signOutAction } from "@/lib/auth/actions";
import type { OrganizationSummaryItem } from "@/lib/organizations/active-organization";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  Icon: typeof LayoutDashboard;
}

const PUBLIC_NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", Icon: Home },
  { href: "/status", label: "Platform Status", Icon: Activity },
];

const AUTHENTICATED_NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", Icon: LayoutDashboard },
  { href: "/projects", label: "Projects", Icon: FolderKanban },
  { href: "/organizations", label: "Organizations", Icon: Building2 },
  { href: "/profile", label: "Profile", Icon: User },
];

const GUEST_NAV_ITEMS: NavItem[] = [
  { href: "/auth/sign-in", label: "Sign In", Icon: LogIn },
  { href: "/auth/sign-up", label: "Create Account", Icon: UserPlus },
];

interface ConsoleShellProps {
  appName: string;
  nodeEnv: string;
  userEmail: string | null;
  activeOrganization?: OrganizationSummaryItem | null;
  organizations?: OrganizationSummaryItem[];
  children: ReactNode;
}

export function ConsoleShell({
  appName,
  nodeEnv,
  userEmail,
  activeOrganization = null,
  organizations = [],
  children,
}: ConsoleShellProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    ...PUBLIC_NAV_ITEMS,
    ...(userEmail !== null ? AUTHENTICATED_NAV_ITEMS : GUEST_NAV_ITEMS),
  ];

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)] md:flex">
      {/* Mobile top bar */}
      <header className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--card)] px-4 py-3 md:hidden">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <Boxes className="h-5 w-5" aria-hidden="true" />
          <span>{appName}</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-expanded={mobileMenuOpen}
          aria-controls="console-sidebar-nav"
          aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          className="inline-flex items-center justify-center rounded-md border border-[var(--border)] p-2 text-sm hover:bg-[var(--muted)]"
        >
          {mobileMenuOpen ? (
            <X className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Menu className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </header>

      {/* Navigation sidebar */}
      <aside
        id="console-sidebar-nav"
        className={cn(
          "border-b border-[var(--border)] bg-[var(--card)] md:flex md:w-64 md:shrink-0 md:flex-col md:border-r md:border-b-0",
          mobileMenuOpen ? "block" : "hidden",
        )}
      >
        <div className="hidden h-14 items-center gap-2.5 border-b border-[var(--border)] px-5 md:flex">
          <Boxes className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="text-sm font-semibold tracking-tight">{appName}</span>
        </div>

        {userEmail !== null && (
          <OrganizationSwitcher
            activeOrganization={activeOrganization}
            organizations={organizations}
            onNavigate={() => setMobileMenuOpen(false)}
          />
        )}

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-3">
          {navItems.map(({ href, label, Icon }) => {
            const isActive =
              href === "/"
                ? pathname === "/"
                : pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMobileMenuOpen(false)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-[var(--border)] p-4 text-xs text-[var(--muted-foreground)]">
          {userEmail !== null && (
            <div className="space-y-2 border-b border-[var(--border)] pb-3">
              <p className="truncate font-medium text-[var(--foreground)]" title={userEmail}>
                {userEmail}
              </p>
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--muted)]"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </form>
            </div>
          )}
          <div>
            <p className="font-medium text-[var(--foreground)]">Milestone 03.1</p>
            <p className="mt-1">Environment: {nodeEnv}</p>
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
