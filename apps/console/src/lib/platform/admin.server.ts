import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import type { Database } from "@/types/database.types";
import { getPlatformAdminEnv, getServerEnv } from "../env.server";
import {
  auditMetadataSchema,
  canAccessPlatformAdmin,
  evaluateBootstrapEligibility,
  mapPlatformAdminError,
} from "./admin-permissions";
import { checkCatalogModuleConsistency } from "./catalog";
import type {
  AdminAdministratorSummary,
  CatalogModuleConsistencyResult,
  CatalogProductStatus,
  OrganizationProductAccessStatus,
  PlatformAdminContext,
  PlatformAdminRole,
  PlatformCatalogProduct,
  ProductModuleManifest,
} from "./contracts";
import {
  createPlatformSupabaseClient,
  getPlatformAdminContext,
  getPlatformUser,
  requirePlatformUser,
  type PlatformUser,
} from "./contracts.server";
import { getDeploymentModuleRegistry } from "./registry";

export type PlatformAdminGuardResult =
  | {
      status: "authorized";
      user: PlatformUser;
      admin: PlatformAdminContext & { isPlatformAdmin: true; adminRole: PlatformAdminRole };
    }
  | {
      status: "forbidden";
      user: PlatformUser;
      admin: PlatformAdminContext;
      reason: "not_platform_admin" | "insufficient_role";
    };

export type PlatformAdminActionAuthResult =
  | {
      ok: true;
      user: PlatformUser;
      admin: PlatformAdminContext & { isPlatformAdmin: true; adminRole: PlatformAdminRole };
      supabase: SupabaseClient<Database>;
    }
  | {
      ok: false;
      code: "UNAUTHENTICATED" | "FORBIDDEN" | "MISCONFIGURED";
      error: string;
    };

export interface AdminOrganizationSummary {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface AdminOrganizationAccessRow {
  id: string;
  organizationId: string;
  productId: string;
  moduleId: string;
  productName: string;
  productStatus: CatalogProductStatus;
  status: OrganizationProductAccessStatus;
  enabledAt: string | null;
  suspendedAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
}

export type { AdminAdministratorSummary };

export interface PlatformAdminAuditEventItem {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

function isAuthorizedContext(
  admin: PlatformAdminContext,
): admin is PlatformAdminContext & { isPlatformAdmin: true; adminRole: PlatformAdminRole } {
  return admin.isPlatformAdmin && admin.adminRole !== null;
}

/**
 * Safely records failed privileged platform-admin attempts without throwing or
 * including secrets/allowlists. Uses DATABASE_URL directly when available.
 */
export async function recordDeniedPlatformAdminAttempt(input: {
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
}): Promise<void> {
  try {
    const serverEnv = getServerEnv();
    if (!serverEnv.databaseUrl) {
      return;
    }

    const metadata = auditMetadataSchema.safeParse({
      outcome: "denied",
      reason: input.reason.slice(0, 120),
    });
    if (!metadata.success) {
      return;
    }

    const sql = postgres(serverEnv.databaseUrl, { max: 1 });
    try {
      await sql`
        SELECT private.record_platform_audit_event(
          ${input.actorUserId}::uuid,
          ${input.action},
          ${input.targetType},
          ${input.targetId},
          ${sql.json(metadata.data)}
        )
      `;
    } finally {
      await sql.end();
    }
  } catch {
    // Non-fatal: denied attempt telemetry must never mask the primary auth response.
  }
}

export async function requirePlatformAdmin(
  returnTo: string = "/platform-admin",
): Promise<PlatformAdminGuardResult> {
  const user = await requirePlatformUser(returnTo);
  const admin = await getPlatformAdminContext({ user });

  if (!isAuthorizedContext(admin) || !canAccessPlatformAdmin(admin.adminRole)) {
    return {
      status: "forbidden",
      user,
      admin,
      reason: "not_platform_admin",
    };
  }

  return {
    status: "authorized",
    user,
    admin,
  };
}

export async function requirePlatformAdminRole(
  requiredRole: PlatformAdminRole,
  returnTo: string = "/platform-admin",
): Promise<PlatformAdminGuardResult> {
  const guard = await requirePlatformAdmin(returnTo);
  if (guard.status === "forbidden") {
    return guard;
  }

  if (requiredRole === "super_admin" && guard.admin.adminRole !== "super_admin") {
    return {
      status: "forbidden",
      user: guard.user,
      admin: guard.admin,
      reason: "insufficient_role",
    };
  }

  return guard;
}

/**
 * Authorizes platform-admin Server Actions independently from page UI state.
 */
export async function authorizePlatformAdminAction(
  requiredRole: PlatformAdminRole = "operator",
  auditContext?: { action: string; targetType: string; targetId?: string },
): Promise<PlatformAdminActionAuthResult> {
  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      code: "MISCONFIGURED",
      error: "Supabase is not configured.",
    };
  }

  const user = await getPlatformUser();
  if (!user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      error: "Your session has expired. Please sign in again.",
    };
  }

  const admin = await getPlatformAdminContext({ supabase, user });
  if (!isAuthorizedContext(admin)) {
    if (auditContext) {
      await recordDeniedPlatformAdminAttempt({
        actorUserId: user.id,
        action: `${auditContext.action}.denied`,
        targetType: auditContext.targetType,
        targetId: auditContext.targetId ?? user.id,
        reason: "not_platform_admin",
      });
    }
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "Platform administrator access is required.",
    };
  }

  if (requiredRole === "super_admin" && admin.adminRole !== "super_admin") {
    if (auditContext) {
      await recordDeniedPlatformAdminAttempt({
        actorUserId: user.id,
        action: `${auditContext.action}.denied`,
        targetType: auditContext.targetType,
        targetId: auditContext.targetId ?? user.id,
        reason: "super_admin_required",
      });
    }
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "This operation requires the super_admin role.",
    };
  }

  return {
    ok: true,
    user,
    admin,
    supabase,
  };
}

export async function getBootstrapEligibilityForCurrentUser(): Promise<{
  user: PlatformUser | null;
  eligible: boolean;
  reason: string;
  configError: boolean;
}> {
  const user = await getPlatformUser();
  if (!user) {
    return { user: null, eligible: false, reason: "unauthenticated", configError: false };
  }

  let allowlist: readonly string[] = [];
  try {
    const adminEnv = getPlatformAdminEnv();
    allowlist = adminEnv.emailAllowlist;
  } catch {
    return { user, eligible: false, reason: "allowlist_invalid", configError: true };
  }

  const admin = await getPlatformAdminContext({ user });
  const check = evaluateBootstrapEligibility({
    authenticated: true,
    email: user.email,
    emailConfirmedAt: user.emailConfirmedAt,
    allowlist,
    existingAdminStatus: admin.status,
  });

  return {
    user,
    eligible: check.eligible,
    reason: check.reason,
    configError: false,
  };
}

export type BootstrapResult =
  | {
      ok: true;
      outcome: "created" | "already_active";
      role: PlatformAdminRole;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Controlled idempotent administrator bootstrap for an authenticated caller whose
 * verified email is listed in `PLATFORM_ADMIN_EMAIL_ALLOWLIST`.
 */
export async function bootstrapCurrentPlatformAdmin(): Promise<BootstrapResult> {
  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return { ok: false, error: "Supabase is not configured." };
  }

  const user = await getPlatformUser();
  if (!user) {
    return { ok: false, error: "Authentication is required before administrator bootstrap." };
  }

  let allowlist: readonly string[];
  try {
    allowlist = getPlatformAdminEnv().emailAllowlist;
  } catch {
    return {
      ok: false,
      error: "Platform administrator allowlist configuration is invalid.",
    };
  }

  const serverEnv = getServerEnv();
  if (!serverEnv.databaseUrl) {
    return {
      ok: false,
      error: "Direct database configuration is required to complete administrator bootstrap.",
    };
  }

  const existing = await getPlatformAdminContext({ supabase, user });
  const eligibility = evaluateBootstrapEligibility({
    authenticated: true,
    email: user.email,
    emailConfirmedAt: user.emailConfirmedAt,
    allowlist,
    existingAdminStatus: existing.status,
  });

  if (!eligibility.eligible) {
    await recordDeniedPlatformAdminAttempt({
      actorUserId: user.id,
      action: "admin.bootstrap_denied",
      targetType: "platform_administrator",
      targetId: user.id,
      reason: eligibility.reason,
    });
    return {
      ok: false,
      error:
        eligibility.reason === "revoked_record_exists"
          ? "This administrator account was revoked and cannot be reactivated via bootstrap."
          : "Your verified account is not eligible for platform administrator bootstrap.",
    };
  }

  const sql = postgres(serverEnv.databaseUrl, { max: 1 });
  try {
    const [row] = await sql<
      Array<{
        outcome: "created" | "already_active";
        role: PlatformAdminRole;
      }>
    >`SELECT outcome, role FROM private.bootstrap_platform_administrator(${user.id}::uuid)`;

    if (!row) {
      return { ok: false, error: "Unable to complete administrator bootstrap." };
    }

    return {
      ok: true,
      outcome: row.outcome,
      role: row.role,
    };
  } catch (error) {
    return {
      ok: false,
      error: mapPlatformAdminError(
        {
          code:
            typeof error === "object" && error && "code" in error ? String(error.code) : undefined,
          message: error instanceof Error ? error.message : String(error),
        },
        "Unable to complete administrator bootstrap.",
      ),
    };
  } finally {
    await sql.end();
  }
}

export async function listAdminCatalogState(): Promise<{
  catalogProducts: PlatformCatalogProduct[];
  commercialModules: ProductModuleManifest[];
  internalModules: ProductModuleManifest[];
  consistencyIssues: Array<Extract<CatalogModuleConsistencyResult, { consistent: false }>>;
}> {
  const registry = getDeploymentModuleRegistry();
  const commercialModules = [...registry.listCommercialModules()];
  const internalModules = [...registry.listInternalModules()];

  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return { catalogProducts: [], commercialModules, internalModules, consistencyIssues: [] };
  }

  const { data, error } = await supabase.rpc("admin_list_platform_products");
  if (error || !data) {
    return { catalogProducts: [], commercialModules, internalModules, consistencyIssues: [] };
  }

  const catalogProducts: PlatformCatalogProduct[] = data.map((row) => ({
    id: row.id,
    moduleId: row.module_id,
    name: row.name,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  const consistencyIssues: Array<Extract<CatalogModuleConsistencyResult, { consistent: false }>> =
    [];
  for (const product of catalogProducts) {
    const check = checkCatalogModuleConsistency({
      product,
      registeredModule: registry.getModule(product.moduleId),
    });
    if (!check.consistent) {
      consistencyIssues.push(check);
    }
  }

  return {
    catalogProducts,
    commercialModules,
    internalModules,
    consistencyIssues,
  };
}

export async function listAdminOrganizations(
  searchQuery?: string,
): Promise<AdminOrganizationSummary[]> {
  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase.rpc("admin_list_organizations", {
    search_query: searchQuery ?? "",
  });
  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.created_at,
  }));
}

export async function getAdminOrganizationProductAccess(
  organizationId: string,
): Promise<AdminOrganizationAccessRow[]> {
  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase.rpc("admin_list_organization_product_access", {
    target_organization_id: organizationId,
  });
  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    organizationId: row.organization_id,
    productId: row.product_id,
    moduleId: row.module_id,
    productName: row.product_name,
    productStatus: row.product_status,
    status: row.status,
    enabledAt: row.enabled_at,
    suspendedAt: row.suspended_at,
    revokedAt: row.revoked_at,
    updatedAt: row.updated_at,
  }));
}

export async function listAdminAdministrators(): Promise<AdminAdministratorSummary[]> {
  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase.rpc("admin_list_administrators");
  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revokedAt: row.revoked_at,
  }));
}

export async function listAdminAuditEvents(
  limit: number = 50,
): Promise<PlatformAdminAuditEventItem[]> {
  const supabase = await createPlatformSupabaseClient();
  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("platform_admin_audit_events")
    .select("id, actor_user_id, action, target_type, target_id, metadata, created_at")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);

  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    actorUserId: row.actor_user_id,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    metadata:
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {},
    createdAt: row.created_at,
  }));
}
