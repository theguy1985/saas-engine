import { describe, expect, it } from "vitest";
import { commercialFixtureModuleManifest } from "@/modules/fixtures/commercial-fixture.manifest";
import { projectsModuleManifest } from "@/modules/projects/manifest";
import {
  buildCustomerCatalogListing,
  checkCatalogModuleConsistency,
  evaluateCommercialProductAccess,
} from "../platform/catalog";
import type {
  OrganizationProductAccessRecord,
  PlatformCatalogProduct,
  ProductModuleManifest,
} from "../platform/contracts";
import { composeProductNavigationItems, createProductRegistry } from "../platform/modules";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const PROD_ID = "22222222-2222-4222-8222-222222222222";

function makeCatalogProduct(
  overrides: Partial<PlatformCatalogProduct> = {},
): PlatformCatalogProduct {
  return {
    id: PROD_ID,
    moduleId: commercialFixtureModuleManifest.id,
    name: "Commercial Fixture",
    description: "Controlled commercial product.",
    status: "published",
    createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

function makeAccessRecord(
  overrides: Partial<OrganizationProductAccessRecord> = {},
): OrganizationProductAccessRecord {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organizationId: ORG_ID,
    productId: PROD_ID,
    status: "enabled",
    enabledAt: "2026-12-02T00:00:00.000Z",
    suspendedAt: null,
    revokedAt: null,
    createdAt: "2026-12-02T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("Product module classification & registry/catalog consistency", () => {
  it("distinguishes internal modules from commercial modules cleanly", () => {
    const registry = createProductRegistry([
      projectsModuleManifest,
      commercialFixtureModuleManifest,
    ]);

    expect(registry.listInternalModules().map((mod) => mod.id)).toEqual(["projects"]);
    expect(registry.listCommercialModules().map((mod) => mod.id)).toEqual(["commercial-fixture"]);
  });

  it("rejects inconsistent catalog references cleanly without executing missing or internal modules", () => {
    expect(
      checkCatalogModuleConsistency({
        product: makeCatalogProduct({ moduleId: "missing-module" }),
        registeredModule: undefined,
      }),
    ).toEqual({
      consistent: false,
      reason: "missing_installed_module",
      moduleId: "missing-module",
      message:
        'Catalog product "missing-module" references a module that is not installed in this deployment.',
    });

    expect(
      checkCatalogModuleConsistency({
        product: makeCatalogProduct({ moduleId: "projects" }),
        registeredModule: projectsModuleManifest,
      }),
    ).toEqual({
      consistent: false,
      reason: "internal_module_in_catalog",
      moduleId: "projects",
      message: 'Internal module "projects" cannot be published as a commercial catalog product.',
    });

    expect(
      checkCatalogModuleConsistency({
        product: makeCatalogProduct(),
        registeredModule: { ...commercialFixtureModuleManifest, status: "disabled" },
      }),
    ).toEqual({
      consistent: false,
      reason: "module_disabled",
      moduleId: "commercial-fixture",
      message: 'Commercial module "commercial-fixture" is disabled in this deployment.',
    });
  });

  it("filters customer catalog listing to published valid commercial modules only", () => {
    const publishedCommercial = makeCatalogProduct();
    const draftCommercial = makeCatalogProduct({
      id: "44444444-4444-4444-8444-444444444444",
      moduleId: "commercial-draft",
      status: "draft",
    });
    const retiredCommercial = makeCatalogProduct({
      id: "55555555-5555-4555-8555-555555555555",
      moduleId: "commercial-retired",
      status: "retired",
    });
    const internalCatalogLeak = makeCatalogProduct({
      id: "66666666-6666-4666-8666-666666666666",
      moduleId: "projects",
      status: "published",
    });
    const uninstalledCatalog = makeCatalogProduct({
      id: "77777777-7777-4777-8777-777777777777",
      moduleId: "crm-uninstalled",
      status: "published",
    });

    const draftMod: ProductModuleManifest = {
      ...commercialFixtureModuleManifest,
      id: "commercial-draft",
      baseRoute: "/commercial-draft",
      navigation: [],
    };
    const retiredMod: ProductModuleManifest = {
      ...commercialFixtureModuleManifest,
      id: "commercial-retired",
      baseRoute: "/commercial-retired",
      navigation: [],
    };

    const result = buildCustomerCatalogListing({
      catalogProducts: [
        publishedCommercial,
        draftCommercial,
        retiredCommercial,
        internalCatalogLeak,
        uninstalledCatalog,
      ],
      registeredModules: [
        projectsModuleManifest,
        commercialFixtureModuleManifest,
        draftMod,
        retiredMod,
      ],
      accessByProductId: new Map([[PROD_ID, makeAccessRecord()]]),
      authenticated: true,
      organizationId: ORG_ID,
      isOrganizationMember: true,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.moduleId).toBe("commercial-fixture");
    expect(result.items[0]?.decision.allowed).toBe(true);
    expect(result.mismatches.map((m) => m.reason)).toEqual([
      "internal_module_in_catalog",
      "missing_installed_module",
    ]);
  });
});

describe("Commercial product-access decision matrix & fail-closed behavior", () => {
  it("fails closed across every boundary and returns explicit denial reasons", () => {
    const product = makeCatalogProduct();
    const enabledAccess = makeAccessRecord();

    expect(
      evaluateCommercialProductAccess({
        moduleId: "unknown",
        registeredModule: undefined,
        catalogProduct: product,
        accessRecord: enabledAccess,
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({ allowed: false, installed: false, reason: "module_not_installed" });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: { ...commercialFixtureModuleManifest, status: "disabled" },
        catalogProduct: product,
        accessRecord: enabledAccess,
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({ allowed: false, installed: true, reason: "module_disabled" });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "projects",
        registeredModule: projectsModuleManifest,
        catalogProduct: makeCatalogProduct({ moduleId: "projects" }),
        accessRecord: enabledAccess,
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({
      allowed: false,
      distribution: "internal",
      reason: "internal_module",
    });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: commercialFixtureModuleManifest,
        catalogProduct: product,
        accessRecord: enabledAccess,
        authenticated: false,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({ allowed: false, reason: "unauthenticated" });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: commercialFixtureModuleManifest,
        catalogProduct: product,
        accessRecord: enabledAccess,
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: false,
      }),
    ).toMatchObject({ allowed: false, reason: "organization_membership_required" });

    for (const badStatus of ["draft", "retired"] as const) {
      expect(
        evaluateCommercialProductAccess({
          moduleId: "commercial-fixture",
          registeredModule: commercialFixtureModuleManifest,
          catalogProduct: makeCatalogProduct({ status: badStatus }),
          accessRecord: enabledAccess,
          authenticated: true,
          organizationId: ORG_ID,
          isOrganizationMember: true,
        }),
      ).toMatchObject({ allowed: false, reason: "product_not_published" });
    }

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: commercialFixtureModuleManifest,
        catalogProduct: product,
        accessRecord: null,
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({ allowed: false, reason: "organization_access_missing" });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: commercialFixtureModuleManifest,
        catalogProduct: product,
        accessRecord: makeAccessRecord({
          status: "suspended",
          suspendedAt: "2026-12-02T01:00:00.000Z",
        }),
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({
      allowed: false,
      reason: "product_suspended",
      accessStatus: "suspended",
    });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: commercialFixtureModuleManifest,
        catalogProduct: product,
        accessRecord: makeAccessRecord({
          status: "revoked",
          revokedAt: "2026-12-02T01:00:00.000Z",
        }),
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({
      allowed: false,
      reason: "product_revoked",
      accessStatus: "revoked",
    });

    expect(
      evaluateCommercialProductAccess({
        moduleId: "commercial-fixture",
        registeredModule: commercialFixtureModuleManifest,
        catalogProduct: product,
        accessRecord: enabledAccess,
        authenticated: true,
        organizationId: ORG_ID,
        isOrganizationMember: true,
      }),
    ).toMatchObject({
      allowed: true,
      reason: "access_granted",
      accessStatus: "enabled",
    });
  });

  it("filters commercial navigation items while preserving internal module navigation", () => {
    const allowedIds = new Set<string>();
    const withoutCommercialAccess = composeProductNavigationItems({
      modules: [projectsModuleManifest, commercialFixtureModuleManifest],
      isModuleVisible: (mod) => mod.distribution === "internal" || allowedIds.has(mod.id),
    });
    expect(withoutCommercialAccess.map((item) => item.moduleId)).toEqual(["projects"]);

    allowedIds.add("commercial-fixture");
    const withCommercialAccess = composeProductNavigationItems({
      modules: [projectsModuleManifest, commercialFixtureModuleManifest],
      isModuleVisible: (mod) => mod.distribution === "internal" || allowedIds.has(mod.id),
    });
    expect(withCommercialAccess.map((item) => item.moduleId)).toEqual([
      "projects",
      "commercial-fixture",
    ]);
  });
});
