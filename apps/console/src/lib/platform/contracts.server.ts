import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { getCurrentUser, requireAuthenticatedUser, type AuthenticatedUser } from "../auth/server";
import type { OrganizationSummaryItem } from "../organizations/active-organization";
import {
  getActiveOrganizationContext,
  resolveActiveOrganizationForClient,
  type ActiveOrganizationContext,
} from "../organizations/server";
import { createSupabaseServerClient } from "../supabase/server";
import {
  buildCustomerCatalogListing,
  checkCatalogModuleConsistency,
  evaluateCommercialProductAccess,
} from "./catalog";
import type {
  CatalogConsistencyIssueReason,
  ComposedNavigationItem,
  CustomerCatalogProductItem,
  OrganizationProductAccessRecord,
  PlatformAdminContext,
  PlatformCatalogProduct,
  ProductAccessDecision,
  ProductModuleManifest,
} from "./contracts";
import { composeProductNavigationItems, type ProductModuleRegistry } from "./modules";
import { getDeploymentModuleRegistry } from "./registry";

export type PlatformUser = AuthenticatedUser;
export type PlatformOrganizationSummary = OrganizationSummaryItem;
export type PlatformActiveOrganizationContext = ActiveOrganizationContext;

interface CatalogProductRow {
  id: string;
  module_id: string;
  name: string;
  description: string | null;
  status: Database["public"]["Enums"]["catalog_product_status"];
  created_at: string;
  updated_at: string;
}

interface OrganizationAccessRow {
  id: string;
  organization_id: string;
  product_id: string;
  status: Database["public"]["Enums"]["organization_product_access_status"];
  enabled_at: string | null;
  suspended_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapCatalogProductRow(row: CatalogProductRow): PlatformCatalogProduct {
  return {
    id: row.id,
    moduleId: row.module_id,
    name: row.name,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapOrganizationAccessRow(row: OrganizationAccessRow): OrganizationProductAccessRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    productId: row.product_id,
    status: row.status,
    enabledAt: row.enabled_at,
    suspendedAt: row.suspended_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Stable platform identity helpers for product modules.
 */
export async function getPlatformUser(): Promise<PlatformUser | null> {
  return getCurrentUser();
}

export async function requirePlatformUser(returnTo: string): Promise<PlatformUser> {
  return requireAuthenticatedUser(returnTo);
}

/**
 * Stable active-organization resolution for product modules.
 * Active organization is navigation/workspace context only; modules must still
 * independently verify membership via PostgreSQL RLS on mutations and lookups.
 */
export async function getPlatformActiveOrganizationContext(): Promise<PlatformActiveOrganizationContext> {
  return getActiveOrganizationContext();
}

export async function resolvePlatformActiveOrganization(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  user: PlatformUser,
): Promise<PlatformActiveOrganizationContext> {
  return resolveActiveOrganizationForClient(supabase, user);
}

/**
 * Provides the authenticated, RLS-enforced server Supabase client.
 * Never exposes service-role credentials.
 */
export async function createPlatformSupabaseClient() {
  return createSupabaseServerClient();
}

/**
 * Resolves commercial product access for an organization through RLS-enforced
 * queries against `public.platform_products`, `public.organization_product_access`,
 * and `public.organization_memberships`.
 *
 * Fails closed across every boundary and never grants commercial access to
 * internal modules or non-members.
 */
export async function resolveProductAccess(input: {
  moduleId: string;
  organizationId?: string | null;
  supabase?: SupabaseClient<Database> | null;
  user?: PlatformUser | null;
  registry?: ProductModuleRegistry;
}): Promise<ProductAccessDecision> {
  const registry = input.registry ?? getDeploymentModuleRegistry();
  const registeredModule = registry.getModule(input.moduleId);

  if (!registeredModule) {
    return evaluateCommercialProductAccess({
      moduleId: input.moduleId,
      registeredModule: undefined,
      catalogProduct: null,
      accessRecord: null,
      authenticated: false,
      organizationId: null,
      isOrganizationMember: false,
    });
  }

  if (registeredModule.status === "disabled" || registeredModule.distribution === "internal") {
    return evaluateCommercialProductAccess({
      moduleId: input.moduleId,
      registeredModule,
      catalogProduct: null,
      accessRecord: null,
      authenticated: false,
      organizationId: null,
      isOrganizationMember: false,
    });
  }

  const supabase =
    input.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const user = input.user === undefined ? await getCurrentUser() : input.user;

  if (!supabase || !user) {
    return evaluateCommercialProductAccess({
      moduleId: input.moduleId,
      registeredModule,
      catalogProduct: null,
      accessRecord: null,
      authenticated: false,
      organizationId: null,
      isOrganizationMember: false,
    });
  }

  let resolvedOrganizationId = input.organizationId ?? null;
  if (resolvedOrganizationId === null) {
    const activeCtx = await resolveActiveOrganizationForClient(supabase, user);
    resolvedOrganizationId = activeCtx.activeOrganization?.id ?? null;
  }

  if (!resolvedOrganizationId) {
    return evaluateCommercialProductAccess({
      moduleId: input.moduleId,
      registeredModule,
      catalogProduct: null,
      accessRecord: null,
      authenticated: true,
      organizationId: null,
      isOrganizationMember: false,
    });
  }

  const { data: membershipRow, error: membershipError } = await supabase
    .from("organization_memberships")
    .select("id")
    .eq("organization_id", resolvedOrganizationId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (membershipError || !membershipRow) {
    return evaluateCommercialProductAccess({
      moduleId: input.moduleId,
      registeredModule,
      catalogProduct: null,
      accessRecord: null,
      authenticated: true,
      organizationId: resolvedOrganizationId,
      isOrganizationMember: false,
    });
  }

  const { data: productRow, error: productError } = await supabase
    .from("platform_products")
    .select("id, module_id, name, description, status, created_at, updated_at")
    .eq("module_id", input.moduleId)
    .maybeSingle();

  const catalogProduct = !productError && productRow ? mapCatalogProductRow(productRow) : null;
  if (!catalogProduct || catalogProduct.status !== "published") {
    return evaluateCommercialProductAccess({
      moduleId: input.moduleId,
      registeredModule,
      catalogProduct,
      accessRecord: null,
      authenticated: true,
      organizationId: resolvedOrganizationId,
      isOrganizationMember: true,
    });
  }

  const { data: accessRow, error: accessError } = await supabase
    .from("organization_product_access")
    .select(
      "id, organization_id, product_id, status, enabled_at, suspended_at, revoked_at, created_at, updated_at",
    )
    .eq("organization_id", resolvedOrganizationId)
    .eq("product_id", catalogProduct.id)
    .maybeSingle();

  const accessRecord = !accessError && accessRow ? mapOrganizationAccessRow(accessRow) : null;

  return evaluateCommercialProductAccess({
    moduleId: input.moduleId,
    registeredModule,
    catalogProduct,
    accessRecord,
    authenticated: true,
    organizationId: resolvedOrganizationId,
    isOrganizationMember: true,
  });
}

export type CommercialProductRouteGuardResult =
  | {
      status: "granted";
      user: PlatformUser;
      decision: ProductAccessDecision;
    }
  | {
      status: "not_installed" | "denied";
      user: PlatformUser;
      decision: ProductAccessDecision;
    };

/**
 * Shared server-side guard for commercial product routes.
 * Authenticates the caller via `requireAuthenticatedUser`, resolves the active
 * organization (or explicit `organizationId`), verifies membership and enabled
 * commercial product access, and never grants access on module registration alone.
 */
export async function requireCommercialProductRoute(input: {
  moduleId: string;
  returnTo: string;
  organizationId?: string | null;
  registry?: ProductModuleRegistry;
}): Promise<CommercialProductRouteGuardResult> {
  const user = await requireAuthenticatedUser(input.returnTo);
  const decision = await resolveProductAccess({
    moduleId: input.moduleId,
    organizationId: input.organizationId,
    user,
    registry: input.registry,
  });

  if (!decision.installed) {
    return { status: "not_installed", user, decision };
  }

  if (!decision.allowed) {
    return { status: "denied", user, decision };
  }

  return { status: "granted", user, decision };
}

/**
 * Filters registered product navigation items for the signed-in user and their
 * active organization:
 * - `internal` modules (such as `Projects`) remain visible without commercial access records.
 * - `commercial` modules are visible only when `resolveProductAccess()` grants access.
 */
export async function getAuthorizedProductNavigation(input: {
  user: PlatformUser;
  activeOrganizationId: string | null;
  supabase?: SupabaseClient<Database> | null;
  registry?: ProductModuleRegistry;
}): Promise<readonly ComposedNavigationItem[]> {
  const registry = input.registry ?? getDeploymentModuleRegistry();
  const modules = registry.listModules();
  const commercialModules = modules.filter(
    (mod) => mod.distribution === "commercial" && mod.status !== "disabled",
  );

  if (commercialModules.length === 0) {
    return composeProductNavigationItems({
      modules,
      isModuleVisible: (mod: ProductModuleManifest) => mod.distribution === "internal",
    });
  }

  const supabase =
    input.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const decisions = await Promise.all(
    commercialModules.map(async (mod) => {
      const decision = await resolveProductAccess({
        moduleId: mod.id,
        organizationId: input.activeOrganizationId,
        supabase,
        user: input.user,
        registry,
      });
      return [mod.id, decision.allowed] as const;
    }),
  );

  const allowedCommercialIds = new Set(
    decisions.filter(([, allowed]) => allowed).map(([moduleId]) => moduleId),
  );

  return composeProductNavigationItems({
    modules,
    isModuleVisible: (mod: ProductModuleManifest) => {
      if (mod.distribution === "internal") {
        return true;
      }
      return allowedCommercialIds.has(mod.id);
    },
  });
}

export interface CustomerProductCatalogResult {
  user: PlatformUser;
  activeOrganization: PlatformOrganizationSummary | null;
  products: CustomerCatalogProductItem[];
  mismatches: Array<{
    moduleId: string;
    reason: CatalogConsistencyIssueReason;
    message: string;
  }>;
}

/**
 * Loads customer-visible published commercial products from `platform_products`
 * along with the active organization's current access state, strictly excluding
 * internal modules, draft/retired entries, and inconsistent catalog records.
 */
export async function listCustomerProductCatalog(input?: {
  registry?: ProductModuleRegistry;
  supabase?: SupabaseClient<Database> | null;
  user?: PlatformUser | null;
}): Promise<CustomerProductCatalogResult> {
  const user = input?.user ?? (await requireAuthenticatedUser("/products"));
  const supabase =
    input?.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const registry = input?.registry ?? getDeploymentModuleRegistry();

  if (!supabase) {
    return {
      user,
      activeOrganization: null,
      products: [],
      mismatches: [],
    };
  }

  const activeCtx = await resolveActiveOrganizationForClient(supabase, user);
  const activeOrganization = activeCtx.activeOrganization;

  const { data: productRows, error: productsError } = await supabase
    .from("platform_products")
    .select("id, module_id, name, description, status, created_at, updated_at")
    .eq("status", "published")
    .order("name", { ascending: true })
    .order("id", { ascending: true });

  if (productsError || !productRows) {
    return {
      user,
      activeOrganization,
      products: [],
      mismatches: [],
    };
  }

  const catalogProducts = productRows.map(mapCatalogProductRow);
  const accessByProductId = new Map<string, OrganizationProductAccessRecord>();

  if (activeOrganization) {
    const { data: accessRows } = await supabase
      .from("organization_product_access")
      .select(
        "id, organization_id, product_id, status, enabled_at, suspended_at, revoked_at, created_at, updated_at",
      )
      .eq("organization_id", activeOrganization.id);

    for (const row of accessRows ?? []) {
      const mapped = mapOrganizationAccessRow(row);
      accessByProductId.set(mapped.productId, mapped);
    }
  }

  const listing = buildCustomerCatalogListing({
    catalogProducts,
    registeredModules: registry.listModules(),
    accessByProductId,
    authenticated: true,
    organizationId: activeOrganization?.id ?? null,
    isOrganizationMember: activeOrganization !== null,
  });

  if (listing.mismatches.length > 0 && typeof console !== "undefined") {
    for (const mismatch of listing.mismatches) {
      console.warn(`[platform-catalog] ${mismatch.message}`);
    }
  }

  return {
    user,
    activeOrganization,
    products: listing.items,
    mismatches: listing.mismatches.map(({ moduleId, reason, message }) => ({
      moduleId,
      reason,
      message,
    })),
  };
}

/**
 * Checks consistency between all installed modules and any catalog row.
 */
export function validateCatalogEntryAgainstRegistry(
  product: PlatformCatalogProduct,
  registry: ProductModuleRegistry = getDeploymentModuleRegistry(),
) {
  return checkCatalogModuleConsistency({
    product,
    registeredModule: registry.getModule(product.moduleId),
  });
}

/**
 * Resolves the caller's database-backed internal platform administrator status.
 * Uses only the authenticated Supabase client (`auth.getUser()` + self-only RLS).
 * Never consults JWT claims, customer organization roles, or the env allowlist.
 */
export async function getPlatformAdminContext(input?: {
  supabase?: SupabaseClient<Database> | null;
  user?: PlatformUser | null;
}): Promise<PlatformAdminContext> {
  const supabase =
    input?.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const user = input?.user === undefined ? await getCurrentUser() : input.user;

  if (!supabase || !user) {
    return {
      isPlatformAdmin: false,
      adminId: null,
      userId: null,
      adminRole: null,
      status: null,
    };
  }

  const { data, error } = await supabase
    .from("platform_administrators")
    .select("id, user_id, role, status")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) {
    return {
      isPlatformAdmin: false,
      adminId: null,
      userId: user.id,
      adminRole: null,
      status: null,
    };
  }

  if (data.status !== "active") {
    return {
      isPlatformAdmin: false,
      adminId: data.id,
      userId: data.user_id,
      adminRole: null,
      status: data.status,
    };
  }

  return {
    isPlatformAdmin: true,
    adminId: data.id,
    userId: data.user_id,
    adminRole: data.role,
    status: "active",
  };
}
