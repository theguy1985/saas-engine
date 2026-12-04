import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { getPlatformAdminEnv } from "../env.server";
import { getInternalDiagnostics, getLivenessStatus } from "../supabase/health";
import { sanitizeAuditMetadata } from "./admin-permissions";
import { type PlatformAdminAuditEventItem } from "./admin.server";
import type { PlatformCatalogProduct } from "./contracts";
import { createPlatformSupabaseClient } from "./contracts.server";
import {
  buildOperationalHealthSummary,
  buildProductRegistryDiagnostics,
  type AuditFilterInput,
  type OperationalHealthSummary,
  type ProductAccessCountSummary,
  type ProductDiagnosticsReport,
} from "./operations";
import { getDeploymentModuleRegistry } from "./registry";

export interface AuditActorSummary {
  userId: string;
  email: string;
  displayName: string | null;
}

export interface PlatformAuditEventView extends PlatformAdminAuditEventItem {
  actorEmail: string | null;
  actorDisplayName: string | null;
}

export interface PlatformAuditQueryResult {
  events: PlatformAuditEventView[];
  selectedEvent: PlatformAuditEventView | null;
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  actors: AuditActorSummary[];
  availableActions: string[];
  availableTargetTypes: string[];
  queryError: string | null;
}

/**
 * Fetches aggregate organization product access counts and compares against
 * the deployment's static module registry and `public.platform_products`.
 * Returns zero tenant business rows or PII.
 */
export async function getPlatformRegistryDiagnostics(
  supabaseOverride?: SupabaseClient<Database> | null,
): Promise<{
  checked: boolean;
  report: ProductDiagnosticsReport;
}> {
  const registry = getDeploymentModuleRegistry();
  const registeredModules = registry.listModules();
  const supabase =
    supabaseOverride === undefined ? await createPlatformSupabaseClient() : supabaseOverride;

  if (!supabase) {
    return {
      checked: false,
      report: buildProductRegistryDiagnostics({
        registeredModules,
        catalogProducts: [],
        accessSummaries: [],
      }),
    };
  }

  const [productsRes, summaryRes] = await Promise.all([
    supabase.rpc("admin_list_platform_products"),
    supabase.rpc("admin_get_product_access_summary"),
  ]);

  if (productsRes.error || !productsRes.data) {
    return {
      checked: false,
      report: buildProductRegistryDiagnostics({
        registeredModules,
        catalogProducts: [],
        accessSummaries: [],
      }),
    };
  }

  const catalogProducts: PlatformCatalogProduct[] = productsRes.data.map((row) => ({
    id: row.id,
    moduleId: row.module_id,
    name: row.name,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  const accessSummaries: ProductAccessCountSummary[] = (summaryRes.data ?? []).map((row) => ({
    productId: row.product_id,
    enabledCount: Number(row.enabled_count ?? 0),
    suspendedCount: Number(row.suspended_count ?? 0),
    revokedCount: Number(row.revoked_count ?? 0),
  }));

  return {
    checked: true,
    report: buildProductRegistryDiagnostics({
      registeredModules,
      catalogProducts,
      accessSummaries,
    }),
  };
}

/**
 * Queries bounded, sanitized platform audit events with validated filters,
 * pagination, actor attribution, and selectable event detail view via RLS.
 */
export async function queryPlatformAuditEvents(
  filters: AuditFilterInput,
  supabaseOverride?: SupabaseClient<Database> | null,
): Promise<PlatformAuditQueryResult> {
  const supabase =
    supabaseOverride === undefined ? await createPlatformSupabaseClient() : supabaseOverride;

  if (!supabase) {
    return {
      events: [],
      selectedEvent: null,
      totalCount: 0,
      page: filters.page,
      pageSize: filters.pageSize,
      totalPages: 1,
      actors: [],
      availableActions: [],
      availableTargetTypes: [],
      queryError: "Supabase client is not configured.",
    };
  }

  const [actorsRes, facetsRes] = await Promise.all([
    supabase.rpc("admin_list_audit_actors"),
    supabase
      .from("platform_admin_audit_events")
      .select("action, target_type")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const actors: AuditActorSummary[] = (actorsRes.data ?? []).map((row) => ({
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
  }));
  const actorById = new Map(actors.map((actor) => [actor.userId, actor]));

  const availableActions = Array.from(
    new Set((facetsRes.data ?? []).map((row) => row.action).filter(Boolean)),
  ).sort();
  const availableTargetTypes = Array.from(
    new Set((facetsRes.data ?? []).map((row) => row.target_type).filter(Boolean)),
  ).sort();

  let query = supabase
    .from("platform_admin_audit_events")
    .select("id, actor_user_id, action, target_type, target_id, metadata, created_at", {
      count: "exact",
    });

  if (filters.actorUserId === "system") {
    query = query.is("actor_user_id", null);
  } else if (filters.actorUserId) {
    query = query.eq("actor_user_id", filters.actorUserId);
  }

  if (filters.action) {
    query = query.eq("action", filters.action);
  }

  if (filters.targetType) {
    query = query.eq("target_type", filters.targetType);
  }

  if (filters.targetId) {
    query = query.ilike("target_id", `%${filters.targetId}%`);
  }

  if (filters.dateFrom) {
    query = query.gte("created_at", `${filters.dateFrom}T00:00:00.000Z`);
  }

  if (filters.dateTo) {
    query = query.lte("created_at", `${filters.dateTo}T23:59:59.999Z`);
  }

  if (filters.search) {
    const q = filters.search;
    query = query.or(`action.ilike.%${q}%,target_type.ilike.%${q}%,target_id.ilike.%${q}%`);
  }

  const from = (filters.page - 1) * filters.pageSize;
  const to = from + filters.pageSize - 1;

  const { data, count, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (error) {
    return {
      events: [],
      selectedEvent: null,
      totalCount: 0,
      page: filters.page,
      pageSize: filters.pageSize,
      totalPages: 1,
      actors,
      availableActions,
      availableTargetTypes,
      queryError: "Unable to query audit events.",
    };
  }

  const toView = (row: {
    id: string;
    actor_user_id: string | null;
    action: string;
    target_type: string;
    target_id: string;
    metadata: unknown;
    created_at: string;
  }): PlatformAuditEventView => {
    const actor = row.actor_user_id ? actorById.get(row.actor_user_id) : undefined;
    return {
      id: row.id,
      actorUserId: row.actor_user_id,
      actorEmail: actor?.email ?? null,
      actorDisplayName: actor?.displayName ?? null,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      metadata: sanitizeAuditMetadata(row.metadata),
      createdAt: row.created_at,
    };
  };

  const events = (data ?? []).map(toView);
  const totalCount = count ?? events.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / filters.pageSize));

  let selectedEvent: PlatformAuditEventView | null = null;
  if (filters.eventId) {
    selectedEvent = events.find((event) => event.id === filters.eventId) ?? null;
    if (!selectedEvent) {
      const { data: detailRow } = await supabase
        .from("platform_admin_audit_events")
        .select("id, actor_user_id, action, target_type, target_id, metadata, created_at")
        .eq("id", filters.eventId)
        .maybeSingle();
      if (detailRow) {
        selectedEvent = toView(detailRow);
      }
    }
  }

  return {
    events,
    selectedEvent,
    totalCount,
    page: filters.page,
    pageSize: filters.pageSize,
    totalPages,
    actors,
    availableActions,
    availableTargetTypes,
    queryError: null,
  };
}

/**
 * Aggregates live application health, readiness, env validation, registry,
 * catalog consistency, and recent denied/error telemetry for platform admins.
 * Never returns credentials, connection strings, allowlists, or stack traces.
 */
export async function getPlatformOperationalHealth(
  supabaseOverride?: SupabaseClient<Database> | null,
): Promise<OperationalHealthSummary> {
  const checkedAt = new Date().toISOString();
  const liveness = getLivenessStatus();

  let adminEnvValid = true;
  let adminAllowlistConfigured = false;
  try {
    const adminEnv = getPlatformAdminEnv();
    adminAllowlistConfigured = adminEnv.hasAllowlist;
  } catch {
    adminEnvValid = false;
  }

  let registryHealthy = true;
  let installedModuleCount = 0;
  let registryError: string | null = null;
  try {
    installedModuleCount = getDeploymentModuleRegistry().listModules().length;
  } catch (error) {
    registryHealthy = false;
    registryError =
      error instanceof Error ? error.message.slice(0, 140) : "Module registry failed validation.";
  }

  const supabase =
    supabaseOverride === undefined ? await createPlatformSupabaseClient() : supabaseOverride;

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [diagnosticsSettled, catalogSettled, deniedCountSettled] = await Promise.allSettled([
    getInternalDiagnostics({ timeoutMs: 2500 }),
    supabase ? getPlatformRegistryDiagnostics(supabase) : Promise.resolve(null),
    supabase
      ? supabase
          .from("platform_admin_audit_events")
          .select("id", { count: "exact", head: true })
          .gte("created_at", sinceIso)
          .or("action.ilike.%.denied,action.ilike.%rejected%")
      : Promise.resolve(null),
  ]);

  const diagnosticsResult =
    diagnosticsSettled.status === "fulfilled" ? diagnosticsSettled.value : null;
  const diagnosticsError = diagnosticsSettled.status === "rejected";

  const catalogResult =
    catalogSettled.status === "fulfilled" && catalogSettled.value !== null
      ? catalogSettled.value
      : null;

  let recentErrorCount: number | null = null;
  if (
    deniedCountSettled.status === "fulfilled" &&
    deniedCountSettled.value &&
    !deniedCountSettled.value.error
  ) {
    recentErrorCount = deniedCountSettled.value.count ?? 0;
  }

  return buildOperationalHealthSummary({
    checkedAt,
    livenessOk: liveness.status === "ok",
    diagnostics: diagnosticsResult
      ? { ...diagnosticsResult.readiness, subsystems: diagnosticsResult.subsystems }
      : null,
    diagnosticsError,
    adminEnvValid,
    adminAllowlistConfigured,
    registryHealthy,
    installedModuleCount,
    registryError,
    catalogChecked: catalogResult?.checked ?? false,
    catalogIssueCount: catalogResult?.checked
      ? catalogResult.report.summary.errorCount + catalogResult.report.summary.warningCount
      : 0,
    recentErrorCount,
  });
}
