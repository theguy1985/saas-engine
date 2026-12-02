"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Boxes, LayoutDashboard, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface NavItem {
  href: string;
  label: string;
  Icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", Icon: LayoutDashboard },
  { href: "/status", label: "Platform Status", Icon: Activity },
];

interface ConsoleShellProps {
  appName: string;
  nodeEnv: string;
  children: ReactNode;
}

export function ConsoleShell({ appName, nodeEnv, children }: ConsoleShellProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map(({ href, label, Icon }) => {
            const isActive = pathname === href;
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

        <div className="border-t border-[var(--border)] p-4 text-xs text-[var(--muted-foreground)]">
          <p className="font-medium text-[var(--foreground)]">Foundation Milestone 01</p>
          <p className="mt-1">Environment: {nodeEnv}</p>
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
