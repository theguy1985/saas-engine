import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/types/database.types";
import { getCurrentUser, type AuthenticatedUser } from "../auth/server";
import { extractZodFieldErrors } from "../forms";
import { getActiveOrganizationContext } from "../organizations/server";
import { sanitizeAuditMetadata } from "../platform/admin-permissions";
import type {
  OrganizationProductAccessStatus,
  PlatformCatalogProduct,
} from "../platform/contracts";
import { getRegisteredProductModule } from "../platform/registry";
import { createSupabaseServerClient } from "../supabase/server";
import {
  canManageOrganizationSubscriptions,
  mapSubscriptionError,
  validateCommercialSubscriptionEligibility,
  type OrganizationSubscriptionEventRecord,
  type OrganizationSubscriptionRecord,
  type OrganizationSubscriptionWithProduct,
  type SubscriptionEligibilityResult,
} from "./domain";
import {
  buildSubscriptionCommercialSummary,
  validatePlanPriceAssociation,
  type SubscriptionCommercialSummary,
} from "./plans";
import type { PlanPricingOperationResult } from "./plans.server";
import { createOrganizationSubscriptionWithPlanInputSchema } from "./schemas";

const uuidSchema = z.string().uuid();

const SUBSCRIPTION_SELECT_COLUMNS =
  "id, organization_id, product_id, plan_id, plan_price_id, plan_code_snapshot, plan_name_snapshot, billing_interval_snapshot, currency_snapshot, unit_amount_minor_snapshot, status, started_at, trial_starts_at, trial_ends_at, current_period_starts_at, current_period_ends_at, cancel_at_period_end, cancel_requested_at, canceled_at, ended_at, created_by, created_at, updated_at, platform_products(id, module_id, name, status)";

interface SubscriptionRowShape {
  id: string;
  organization_id: string;
  product_id: string;
  plan_id: string | null;
  plan_price_id: string | null;
  plan_code_snapshot: string | null;
  plan_name_snapshot: string | null;
  billing_interval_snapshot: Database["public"]["Enums"]["billing_interval"] | null;
  currency_snapshot: string | null;
  unit_amount_minor_snapshot: number | null;
  status: OrganizationSubscriptionRecord["status"];
  started_at: string | null;
  trial_starts_at: string | null;
  trial_ends_at: string | null;
  current_period_starts_at: string | null;
  current_period_ends_at: string | null;
  cancel_at_period_end: boolean;
  cancel_requested_at: string | null;
  canceled_at: string | null;
  ended_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  platform_products: {
    id: string;
    module_id: string;
    name: string;
    status: string;
  } | null;
}

function mapSubscriptionRow(
  row: SubscriptionRowShape,
  accessByProductId: ReadonlyMap<string, OrganizationProductAccessStatus>,
): OrganizationSubscriptionWithProduct {
  const isLegacySubscription =
    row.plan_id === null ||
    row.plan_price_id === null ||
    row.currency_snapshot === null ||
    row.unit_amount_minor_snapshot === null ||
    row.billing_interval_snapshot === null;

  return {
    id: row.id,
    organizationId: row.organization_id,
    productId: row.product_id,
    planId: row.plan_id,
    planPriceId: row.plan_price_id,
    planCodeSnapshot: row.plan_code_snapshot,
    planNameSnapshot: row.plan_name_snapshot,
    billingIntervalSnapshot: row.billing_interval_snapshot,
    currencySnapshot: row.currency_snapshot,
    unitAmountMinorSnapshot: row.unit_amount_minor_snapshot,
    isLegacySubscription,
    status: row.status,
    startedAt: row.started_at,
    trialStartsAt: row.trial_starts_at,
    trialEndsAt: row.trial_ends_at,
    currentPeriodStartsAt: row.current_period_starts_at,
    currentPeriodEndsAt: row.current_period_ends_at,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    cancelRequestedAt: row.cancel_requested_at,
    canceledAt: row.canceled_at,
    endedAt: row.ended_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    moduleId: row.platform_products?.module_id ?? null,
    productName: row.platform_products?.name ?? "Unavailable or retired catalog product",
    productStatus: row.platform_products?.status ?? null,
    runtimeAccessStatus: accessByProductId.get(row.product_id) ?? null,
  };
}

/**
 * Resolves commercial subscription eligibility for future subscription creation
 * paths by combining PostgreSQL catalog state (`public.platform_products`)
 * with static application module registry validation (`getRegisteredProductModule`),
 * without any dynamic module loading.
 */
export async function resolveCommercialSubscriptionEligibility(input: {
  productId: string;
  supabase?: SupabaseClient<Database> | null;
  user?: AuthenticatedUser | null;
}): Promise<SubscriptionEligibilityResult> {
  if (!uuidSchema.safeParse(input.productId).success) {
    return validateCommercialSubscriptionEligibility({
      product: null,
      registeredModule: undefined,
    });
  }

  const supabase =
    input.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const user = input.user === undefined ? await getCurrentUser() : input.user;

  if (!supabase || !user) {
    return validateCommercialSubscriptionEligibility({
      product: null,
      registeredModule: undefined,
    });
  }

  const { data, error } = await supabase
    .from("platform_products")
    .select("id, module_id, name, description, status, created_at, updated_at")
    .eq("id", input.productId)
    .maybeSingle();

  if (error || !data) {
    return validateCommercialSubscriptionEligibility({
      product: null,
      registeredModule: undefined,
    });
  }

  const product: PlatformCatalogProduct = {
    id: data.id,
    moduleId: data.module_id,
    name: data.name,
    description: data.description,
    status: data.status,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };

  return validateCommercialSubscriptionEligibility({
    product,
    registeredModule: getRegisteredProductModule(product.moduleId),
  });
}

/**
 * Retrieves all organization-owned product subscriptions via the caller's
 * RLS-enforced Supabase session, paired with independent runtime
 * `organization_product_access` states without ever inferring access from
 * commercial subscription status.
 */
export async function getOrganizationSubscriptions(input: {
  organizationId: string;
  supabase?: SupabaseClient<Database> | null;
  user?: AuthenticatedUser | null;
}): Promise<OrganizationSubscriptionWithProduct[]> {
  if (!uuidSchema.safeParse(input.organizationId).success) {
    return [];
  }

  const supabase =
    input.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const user = input.user === undefined ? await getCurrentUser() : input.user;

  if (!supabase || !user) {
    return [];
  }

  const [subsRes, accessRes] = await Promise.all([
    supabase
      .from("organization_subscriptions")
      .select(SUBSCRIPTION_SELECT_COLUMNS)
      .eq("organization_id", input.organizationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
    supabase
      .from("organization_product_access")
      .select("product_id, status")
      .eq("organization_id", input.organizationId),
  ]);

  if (subsRes.error || !subsRes.data) {
    return [];
  }

  const accessByProductId = new Map<string, OrganizationProductAccessStatus>();
  for (const row of accessRes.data ?? []) {
    accessByProductId.set(row.product_id, row.status);
  }

  return subsRes.data.map((row) =>
    mapSubscriptionRow(
      {
        ...row,
        platform_products: Array.isArray(row.platform_products)
          ? (row.platform_products[0] ?? null)
          : row.platform_products,
      },
      accessByProductId,
    ),
  );
}

/**
 * Retrieves a single organization-owned subscription scoped to `organizationId`.
 */
export async function getOrganizationSubscription(input: {
  organizationId: string;
  subscriptionId: string;
  supabase?: SupabaseClient<Database> | null;
  user?: AuthenticatedUser | null;
}): Promise<OrganizationSubscriptionWithProduct | null> {
  if (
    !uuidSchema.safeParse(input.organizationId).success ||
    !uuidSchema.safeParse(input.subscriptionId).success
  ) {
    return null;
  }

  const supabase =
    input.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const user = input.user === undefined ? await getCurrentUser() : input.user;

  if (!supabase || !user) {
    return null;
  }

  const { data, error } = await supabase
    .from("organization_subscriptions")
    .select(SUBSCRIPTION_SELECT_COLUMNS)
    .eq("organization_id", input.organizationId)
    .eq("id", input.subscriptionId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const { data: accessRow } = await supabase
    .from("organization_product_access")
    .select("status")
    .eq("organization_id", input.organizationId)
    .eq("product_id", data.product_id)
    .maybeSingle();

  const accessMap = new Map<string, OrganizationProductAccessStatus>();
  if (accessRow) {
    accessMap.set(data.product_id, accessRow.status);
  }

  return mapSubscriptionRow(
    {
      ...data,
      platform_products: Array.isArray(data.platform_products)
        ? (data.platform_products[0] ?? null)
        : data.platform_products,
    },
    accessMap,
  );
}

/**
 * Retrieves bounded append-only lifecycle events for a subscription scoped
 * strictly to its owning organization through RLS.
 */
export async function getSubscriptionEvents(input: {
  organizationId: string;
  subscriptionId?: string;
  limit?: number;
  supabase?: SupabaseClient<Database> | null;
  user?: AuthenticatedUser | null;
}): Promise<OrganizationSubscriptionEventRecord[]> {
  if (!uuidSchema.safeParse(input.organizationId).success) {
    return [];
  }
  if (input.subscriptionId && !uuidSchema.safeParse(input.subscriptionId).success) {
    return [];
  }

  const supabase =
    input.supabase === undefined ? await createSupabaseServerClient() : input.supabase;
  const user = input.user === undefined ? await getCurrentUser() : input.user;

  if (!supabase || !user) {
    return [];
  }

  const boundedLimit = Math.min(Math.max(input.limit ?? 50, 1), 100);

  let query = supabase
    .from("organization_subscription_events")
    .select(
      "id, subscription_id, organization_id, event_type, previous_status, new_status, actor_user_id, actor_type, metadata, created_at",
    )
    .eq("organization_id", input.organizationId);

  if (input.subscriptionId) {
    query = query.eq("subscription_id", input.subscriptionId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(boundedLimit);

  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    subscriptionId: row.subscription_id,
    organizationId: row.organization_id,
    eventType: row.event_type,
    previousStatus: row.previous_status,
    newStatus: row.new_status,
    actorUserId: row.actor_user_id,
    actorType: row.actor_type,
    metadata: sanitizeAuditMetadata(row.metadata),
    createdAt: row.created_at,
  }));
}

/**
 * Creates a commercial organization subscription bound to a published product,
 * published plan, and published effective plan price via an RLS-scoped
 * authenticated session. Never modifies `organization_product_access` and never
 * accepts client-supplied actor identities, roles, or price snapshots.
 */
export async function createOrganizationSubscription(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<OrganizationSubscriptionWithProduct>> {
  const orgContext = await getActiveOrganizationContext();
  if (!orgContext.authenticated || !orgContext.user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      error: "Authentication is required to create an organization subscription.",
    };
  }

  const parsed = createOrganizationSubscriptionWithPlanInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      error: parsed.error.issues[0]?.message ?? "Invalid subscription creation payload.",
      fieldErrors: extractZodFieldErrors(parsed.error),
    };
  }

  const membership = orgContext.organizations.find(
    (organization) => organization.id === parsed.data.organizationId,
  );
  if (!membership) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "You do not belong to the target organization.",
    };
  }

  if (orgContext.activeOrganization?.id !== parsed.data.organizationId) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "Switch your active organization context before creating a subscription for it.",
    };
  }

  if (!canManageOrganizationSubscriptions(membership.role)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "Only organization owners or administrators can create subscriptions.",
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      code: "MISCONFIGURED",
      error: "Supabase is not configured.",
    };
  }

  const [productRes, planRes, priceRes] = await Promise.all([
    supabase
      .from("platform_products")
      .select("id, module_id, name, description, status, created_at, updated_at")
      .eq("id", parsed.data.productId)
      .maybeSingle(),
    supabase
      .from("product_plans")
      .select(
        "id, product_id, code, name, description, status, display_order, published_at, archived_at, created_by, created_at, updated_at",
      )
      .eq("id", parsed.data.planId)
      .maybeSingle(),
    supabase
      .from("product_plan_prices")
      .select(
        "id, plan_id, billing_interval, currency, unit_amount_minor, status, effective_from, effective_until, published_at, retired_at, created_by, created_at, updated_at",
      )
      .eq("id", parsed.data.planPriceId)
      .maybeSingle(),
  ]);

  const product: PlatformCatalogProduct | null = productRes.data
    ? {
        id: productRes.data.id,
        moduleId: productRes.data.module_id,
        name: productRes.data.name,
        description: productRes.data.description,
        status: productRes.data.status,
        createdAt: productRes.data.created_at,
        updatedAt: productRes.data.updated_at,
      }
    : null;

  const registeredModule = product ? getRegisteredProductModule(product.moduleId) : undefined;
  const association = validatePlanPriceAssociation({
    product,
    registeredModule,
    plan: planRes.data,
    price: priceRes.data,
  });

  if (!association.valid) {
    const code =
      association.reason === "plan_missing" || association.reason === "price_missing"
        ? "NOT_FOUND"
        : "CONFLICT";
    return {
      ok: false,
      code,
      error: association.message,
    };
  }

  const { data: createdRow, error: rpcError } = await supabase.rpc(
    "create_organization_subscription",
    {
      p_organization_id: parsed.data.organizationId,
      p_product_id: parsed.data.productId,
      p_plan_id: parsed.data.planId,
      p_plan_price_id: parsed.data.planPriceId,
      p_initial_status: parsed.data.initialStatus,
      p_period_starts_at: parsed.data.periodStartsAt ?? undefined,
      p_period_ends_at: parsed.data.periodEndsAt ?? undefined,
      p_trial_ends_at: parsed.data.trialEndsAt ?? undefined,
      p_metadata: parsed.data.metadata,
    },
  );

  if (rpcError || !createdRow) {
    const mapped = mapSubscriptionError(rpcError, "Unable to create organization subscription.");
    const failureCode =
      rpcError?.code === "42501"
        ? "FORBIDDEN"
        : rpcError?.code === "P0002"
          ? "NOT_FOUND"
          : rpcError?.code === "23505" || rpcError?.code === "23P01"
            ? "CONFLICT"
            : rpcError?.code === "22023" || rpcError?.code === "23514"
              ? "VALIDATION_ERROR"
              : "DATABASE_ERROR";
    return {
      ok: false,
      code: failureCode,
      error: mapped,
    };
  }

  const { data: accessRow } = await supabase
    .from("organization_product_access")
    .select("status")
    .eq("organization_id", parsed.data.organizationId)
    .eq("product_id", parsed.data.productId)
    .maybeSingle();

  const accessMap = new Map<string, OrganizationProductAccessStatus>();
  if (accessRow) {
    accessMap.set(parsed.data.productId, accessRow.status);
  }

  return {
    ok: true,
    data: mapSubscriptionRow(
      {
        ...createdRow,
        platform_products: productRes.data
          ? {
              id: productRes.data.id,
              module_id: productRes.data.module_id,
              name: productRes.data.name,
              status: productRes.data.status,
            }
          : null,
      },
      accessMap,
    ),
  };
}

/**
 * Returns commercial plan/price summaries for an organization's subscriptions,
 * preserving legacy null-plan compatibility and historical price snapshots.
 */
export async function getOrganizationSubscriptionCommercialSummaries(input: {
  organizationId: string;
  supabase?: SupabaseClient<Database> | null;
  user?: AuthenticatedUser | null;
}): Promise<SubscriptionCommercialSummary[]> {
  const subscriptions = await getOrganizationSubscriptions(input);
  return subscriptions.map(buildSubscriptionCommercialSummary);
}
