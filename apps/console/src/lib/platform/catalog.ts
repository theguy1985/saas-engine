import type {
  CatalogModuleConsistencyResult,
  CustomerCatalogProductItem,
  OrganizationProductAccessRecord,
  PlatformCatalogProduct,
  ProductAccessDecision,
  ProductModuleManifest,
} from "./contracts";

/**
 * Validates that a catalog product record matches a valid installed commercial
 * module. Never treats missing, internal, or disabled modules as commercial
 * executable products.
 */
export function checkCatalogModuleConsistency(input: {
  product: PlatformCatalogProduct;
  registeredModule: ProductModuleManifest | undefined;
}): CatalogModuleConsistencyResult {
  const { product, registeredModule } = input;

  if (!registeredModule) {
    return {
      consistent: false,
      reason: "missing_installed_module",
      moduleId: product.moduleId,
      message: `Catalog product "${product.moduleId}" references a module that is not installed in this deployment.`,
    };
  }

  if (registeredModule.distribution === "internal") {
    return {
      consistent: false,
      reason: "internal_module_in_catalog",
      moduleId: product.moduleId,
      message: `Internal module "${product.moduleId}" cannot be published as a commercial catalog product.`,
    };
  }

  if (registeredModule.status === "disabled") {
    return {
      consistent: false,
      reason: "module_disabled",
      moduleId: product.moduleId,
      message: `Commercial module "${product.moduleId}" is disabled in this deployment.`,
    };
  }

  return {
    consistent: true,
    module: registeredModule,
    product,
  };
}

/**
 * Pure fail-closed decision matrix evaluating commercial product access.
 *
 * Evaluation order:
 *   1. Module is installed in the deployment and not disabled.
 *   2. Module is classified as `commercial` (never `internal`).
 *   3. Caller is authenticated and belongs to the target organization.
 *   4. Catalog product record exists and is `published`.
 *   5. Organization has an `enabled` product-access record.
 */
export function evaluateCommercialProductAccess(input: {
  moduleId: string;
  registeredModule: ProductModuleManifest | undefined;
  catalogProduct: PlatformCatalogProduct | null | undefined;
  accessRecord: OrganizationProductAccessRecord | null | undefined;
  authenticated: boolean;
  organizationId: string | null;
  isOrganizationMember: boolean;
}): ProductAccessDecision {
  const {
    moduleId,
    registeredModule,
    catalogProduct,
    accessRecord,
    authenticated,
    organizationId,
    isOrganizationMember,
  } = input;

  if (!registeredModule) {
    return {
      moduleId,
      distribution: null,
      installed: false,
      allowed: false,
      reason: "module_not_installed",
      organizationId: null,
      productId: null,
      accessStatus: null,
    };
  }

  if (registeredModule.status === "disabled") {
    return {
      moduleId,
      distribution: registeredModule.distribution,
      installed: true,
      allowed: false,
      reason: "module_disabled",
      organizationId: null,
      productId: null,
      accessStatus: null,
    };
  }

  if (registeredModule.distribution === "internal") {
    return {
      moduleId,
      distribution: "internal",
      installed: true,
      allowed: false,
      reason: "internal_module",
      organizationId: null,
      productId: null,
      accessStatus: null,
    };
  }

  if (!authenticated) {
    return {
      moduleId,
      distribution: "commercial",
      installed: true,
      allowed: false,
      reason: "unauthenticated",
      organizationId: null,
      productId: catalogProduct?.id ?? null,
      accessStatus: null,
    };
  }

  if (!organizationId || !isOrganizationMember) {
    return {
      moduleId,
      distribution: "commercial",
      installed: true,
      allowed: false,
      reason: "organization_membership_required",
      organizationId: null,
      productId: catalogProduct?.id ?? null,
      accessStatus: null,
    };
  }

  if (!catalogProduct || catalogProduct.status !== "published") {
    return {
      moduleId,
      distribution: "commercial",
      installed: true,
      allowed: false,
      reason: "product_not_published",
      organizationId,
      productId: catalogProduct?.id ?? null,
      accessStatus: null,
    };
  }

  if (!accessRecord) {
    return {
      moduleId,
      distribution: "commercial",
      installed: true,
      allowed: false,
      reason: "organization_access_missing",
      organizationId,
      productId: catalogProduct.id,
      accessStatus: null,
    };
  }

  if (accessRecord.status === "suspended") {
    return {
      moduleId,
      distribution: "commercial",
      installed: true,
      allowed: false,
      reason: "product_suspended",
      organizationId,
      productId: catalogProduct.id,
      accessStatus: "suspended",
    };
  }

  if (accessRecord.status === "revoked") {
    return {
      moduleId,
      distribution: "commercial",
      installed: true,
      allowed: false,
      reason: "product_revoked",
      organizationId,
      productId: catalogProduct.id,
      accessStatus: "revoked",
    };
  }

  return {
    moduleId,
    distribution: "commercial",
    installed: true,
    allowed: true,
    reason: "access_granted",
    organizationId,
    productId: catalogProduct.id,
    accessStatus: "enabled",
  };
}

/**
 * Combines published DB catalog records with installed commercial modules,
 * filtering out inconsistent, draft, retired, internal, or missing-module rows.
 */
export function buildCustomerCatalogListing(input: {
  catalogProducts: readonly PlatformCatalogProduct[];
  registeredModules: readonly ProductModuleManifest[];
  accessByProductId: ReadonlyMap<string, OrganizationProductAccessRecord>;
  authenticated: boolean;
  organizationId: string | null;
  isOrganizationMember: boolean;
}): {
  items: CustomerCatalogProductItem[];
  mismatches: Array<Extract<CatalogModuleConsistencyResult, { consistent: false }>>;
} {
  const modulesById = new Map(input.registeredModules.map((mod) => [mod.id, mod]));
  const items: CustomerCatalogProductItem[] = [];
  const mismatches: Array<Extract<CatalogModuleConsistencyResult, { consistent: false }>> = [];

  for (const product of input.catalogProducts) {
    if (product.status !== "published") {
      continue;
    }

    const registeredModule = modulesById.get(product.moduleId);
    const consistency = checkCatalogModuleConsistency({ product, registeredModule });
    if (!consistency.consistent) {
      mismatches.push(consistency);
      continue;
    }

    const accessRecord = input.accessByProductId.get(product.id) ?? null;
    const decision = evaluateCommercialProductAccess({
      moduleId: product.moduleId,
      registeredModule: consistency.module,
      catalogProduct: product,
      accessRecord,
      authenticated: input.authenticated,
      organizationId: input.organizationId,
      isOrganizationMember: input.isOrganizationMember,
    });

    items.push({
      id: product.id,
      moduleId: product.moduleId,
      name: product.name,
      description: product.description,
      baseRoute: consistency.module.baseRoute,
      decision,
    });
  }

  return { items, mismatches };
}
