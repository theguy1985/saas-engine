import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ConsoleShell } from "@/components/console-shell";
import { EnvValidationError, getPublicEnv } from "@/lib/env";
import type { OrganizationSummaryItem } from "@/lib/organizations/active-organization";
import { getActiveOrganizationContext } from "@/lib/organizations/server";
import type { ComposedNavigationItem, PlatformAdminRole } from "@/lib/platform/contracts";
import {
  getAuthorizedProductNavigation,
  getPlatformAdminContext,
} from "@/lib/platform/contracts.server";
import "./globals.css";

export const metadata: Metadata = {
  title: "SaaS Engine — Platform Console",
  description:
    "Open-source, modular SaaS platform engineering foundation and administration console.",
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  let appName = "SaaS Engine";
  let nodeEnv = "unknown";
  let userEmail: string | null = null;
  let activeOrganization: OrganizationSummaryItem | null = null;
  let organizations: OrganizationSummaryItem[] = [];
  let productNavItems: readonly ComposedNavigationItem[] = [];
  let platformAdminRole: PlatformAdminRole | null = null;

  try {
    const env = getPublicEnv();
    appName = env.appName;
    nodeEnv = env.nodeEnv;

    if (env.supabase.configured) {
      const orgContext = await getActiveOrganizationContext();
      userEmail = orgContext.user?.email ?? null;
      activeOrganization = orgContext.activeOrganization;
      organizations = orgContext.organizations;

      if (orgContext.user !== null) {
        const [authorizedProducts, adminContext] = await Promise.all([
          getAuthorizedProductNavigation({
            user: orgContext.user,
            activeOrganizationId: activeOrganization?.id ?? null,
          }),
          getPlatformAdminContext({ user: orgContext.user }),
        ]);
        productNavItems = authorizedProducts;
        platformAdminRole = adminContext.isPlatformAdmin ? adminContext.adminRole : null;
      }
    }
  } catch (error) {
    if (error instanceof EnvValidationError) {
      nodeEnv = "invalid";
    }
  }

  return (
    <html lang="en">
      <body className="antialiased">
        <ConsoleShell
          appName={appName}
          nodeEnv={nodeEnv}
          userEmail={userEmail}
          activeOrganization={activeOrganization}
          organizations={organizations}
          productNavItems={productNavItems}
          platformAdminRole={platformAdminRole}
        >
          {children}
        </ConsoleShell>
      </body>
    </html>
  );
}
