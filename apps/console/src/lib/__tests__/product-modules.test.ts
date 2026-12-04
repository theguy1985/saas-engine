import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { projectsModuleManifest } from "@/modules/projects/manifest";
import type { ProductModuleManifest } from "../platform/contracts";
import {
  buildNavigationGroups,
  composeProductNavigationItems,
  createProductRegistry,
  isValidAppRelativeRoute,
  productModuleManifestSchema,
} from "../platform/modules";
import {
  getInstalledProductNavigation,
  getRegisteredProductBaseRoutes,
  getRegisteredProductModule,
  isProductModuleInstalled,
  listRegisteredProductModules,
} from "../platform/registry";

vi.mock("server-only", () => ({}));

import { getPlatformAdminContext, resolveProductAccess } from "../platform/contracts.server";

function createSampleModule(overrides: Partial<ProductModuleManifest> = {}): ProductModuleManifest {
  return {
    id: "analytics",
    name: "Analytics",
    description: "Tenant usage and event telemetry dashboards.",
    version: "1.0.0",
    distribution: "commercial",
    baseRoute: "/analytics",
    icon: "layout-grid",
    status: "active",
    requiredCapabilities: ["auth", "organizations", "rls-database"],
    navigation: [
      {
        id: "analytics.overview",
        label: "Analytics",
        href: "/analytics",
        icon: "layout-grid",
      },
    ],
    ...overrides,
  };
}

describe("Product module manifest validation & static registry", () => {
  it("registers Projects as the first reference module in the central registry", () => {
    const modules = listRegisteredProductModules();
    expect(modules.length).toBeGreaterThanOrEqual(1);
    expect(isProductModuleInstalled("projects")).toBe(true);
    expect(isProductModuleInstalled("non-existent-module")).toBe(false);

    const registeredProjects = getRegisteredProductModule("projects");
    expect(registeredProjects).toEqual(projectsModuleManifest);
    expect(registeredProjects?.distribution).toBe("internal");
    expect(getRegisteredProductBaseRoutes()).toContain("/projects");
  });

  it("validates manifests and rejects invalid module IDs, versions, or routes", () => {
    expect(productModuleManifestSchema.safeParse(projectsModuleManifest).success).toBe(true);

    expect(
      productModuleManifestSchema.safeParse(createSampleModule({ id: "Invalid_ID" })).success,
    ).toBe(false);
    expect(
      productModuleManifestSchema.safeParse(createSampleModule({ version: "v1" })).success,
    ).toBe(false);
    expect(
      productModuleManifestSchema.safeParse(
        createSampleModule({ baseRoute: "https://evil.example.com/analytics" }),
      ).success,
    ).toBe(false);
    expect(
      productModuleManifestSchema.safeParse(createSampleModule({ baseRoute: "//evil.example.com" }))
        .success,
    ).toBe(false);
  });

  it("validates application-relative route paths strictly", () => {
    expect(isValidAppRelativeRoute("/projects")).toBe(true);
    expect(isValidAppRelativeRoute("/analytics/reports")).toBe(true);

    for (const invalid of [
      "projects",
      "//evil.com",
      "https://example.com/x",
      "/projects/",
      "/projects?tab=1",
      "/projects#hash",
      "/projects\\bad",
    ]) {
      expect(isValidAppRelativeRoute(invalid)).toBe(false);
    }
  });

  it("rejects duplicate module IDs, reserved core routes, and conflicting module routes", () => {
    const sample = createSampleModule();
    expect(() => createProductRegistry([sample, { ...sample }])).toThrowError(
      /Duplicate product module registration/,
    );

    expect(() =>
      createProductRegistry([
        createSampleModule({
          id: "org-override",
          baseRoute: "/organizations/extra",
          navigation: [
            {
              id: "org-override.main",
              label: "Bad Route",
              href: "/organizations/extra",
              icon: "boxes",
            },
          ],
        }),
      ]),
    ).toThrowError(/conflicts with reserved platform route/);

    expect(() =>
      createProductRegistry([
        sample,
        createSampleModule({
          id: "analytics-v2",
          baseRoute: "/analytics/reports",
          navigation: [
            {
              id: "analytics-v2.main",
              label: "Analytics v2",
              href: "/analytics/reports",
              icon: "layers",
            },
          ],
        }),
      ]),
    ).toThrowError(/conflicts with registered route/);
  });

  it("rejects duplicate navigation identifiers, conflicting hrefs, and out-of-scope routes", () => {
    expect(() =>
      createProductRegistry([
        createSampleModule({
          navigation: [
            {
              id: "dup.nav",
              label: "One",
              href: "/analytics",
              icon: "layout-grid",
            },
            {
              id: "dup.nav",
              label: "Two",
              href: "/analytics/events",
              icon: "layout-grid",
            },
          ],
        }),
      ]),
    ).toThrowError(/Duplicate navigation identifier/);

    expect(() =>
      createProductRegistry([
        createSampleModule({
          navigation: [
            {
              id: "analytics.other",
              label: "Other",
              href: "/outside-base",
              icon: "layout-grid",
            },
          ],
        }),
      ]),
    ).toThrowError(/must stay within baseRoute/);
  });
});

describe("Navigation composition, boundaries & future integration contracts", () => {
  it("composes grouped Platform and Products navigation from registered modules", () => {
    const productItems = getInstalledProductNavigation();
    expect(productItems).toEqual([
      {
        id: "projects.overview",
        label: "Projects",
        href: "/projects",
        icon: "folder-kanban",
        moduleId: "projects",
        description: "Active organization projects",
      },
    ]);

    const groups = buildNavigationGroups({
      platformItems: [
        { id: "core.dashboard", label: "Dashboard", href: "/dashboard", icon: "layout-grid" },
      ],
      productItems,
    });
    expect(groups.map((g) => g.id)).toEqual(["platform", "products"]);

    // Disabled modules are excluded automatically; access filter hook can filter dynamically.
    const visible = composeProductNavigationItems({
      modules: [projectsModuleManifest, createSampleModule({ status: "disabled" })],
      isModuleVisible: (mod) => mod.id === "projects",
    });
    expect(visible).toHaveLength(1);
    expect(visible[0]?.moduleId).toBe("projects");
  });

  it("enforces future product-access and platform-admin boundaries without leaking privileges", async () => {
    const adminCtx = await getPlatformAdminContext();
    expect(adminCtx).toEqual({
      isPlatformAdmin: false,
      adminId: null,
      userId: null,
      adminRole: null,
      status: null,
    });

    expect(
      await resolveProductAccess({
        moduleId: "projects",
      }),
    ).toEqual({
      moduleId: "projects",
      distribution: "internal",
      installed: true,
      allowed: false,
      reason: "internal_module",
      organizationId: null,
      productId: null,
      accessStatus: null,
    });

    expect(
      await resolveProductAccess({
        moduleId: "unknown",
      }),
    ).toEqual({
      moduleId: "unknown",
      distribution: null,
      installed: false,
      allowed: false,
      reason: "module_not_installed",
      organizationId: null,
      productId: null,
      accessStatus: null,
    });
  });

  it("isolates platform core from Projects internals and keeps client module code safe", () => {
    const srcRoot = path.resolve(import.meta.dirname, "../..");
    const coreFiles = [
      path.join(srcRoot, "components/console-shell.tsx"),
      path.join(srcRoot, "lib/auth/redirects.ts"),
      path.join(srcRoot, "lib/platform/contracts.ts"),
      path.join(srcRoot, "lib/platform/contracts.server.ts"),
      path.join(srcRoot, "lib/platform/modules.ts"),
      path.join(srcRoot, "modules/projects/manifest.ts"),
    ];

    for (const filePath of coreFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toContain("@/lib/projects/");
      expect(content).not.toContain("@/components/projects/");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }

    // Registry imports only the Projects manifest, never domain/actions/components.
    const registryContent = fs.readFileSync(path.join(srcRoot, "lib/platform/registry.ts"), "utf8");
    expect(registryContent).toContain("@/modules/projects/manifest");
    expect(registryContent).not.toContain("@/lib/projects/");
    expect(registryContent).not.toContain("@/components/projects/");
  });
});
