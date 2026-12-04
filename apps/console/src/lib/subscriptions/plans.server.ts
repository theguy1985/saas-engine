import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/types/database.types";
import { getCurrentUser } from "../auth/server";
import { extractZodFieldErrors } from "../forms";
import { authorizePlatformAdminAction } from "../platform/admin.server";
import { mapPlatformAdminError } from "../platform/admin-permissions";
import type { DatabaseErrorLike, PlatformCatalogProduct } from "../platform/contracts";
import { getRegisteredProductModule } from "../platform/registry";
import { createSupabaseServerClient } from "../supabase/server";
import { validateCommercialSubscriptionEligibility } from "./domain";
import {
  buildPlanDetail,
  buildPlanSummary,
  buildPriceSummary,
  canPublishPlan,
  canPublishPrice,
  type PlanDetail,
  type PlanSummary,
  type PriceSummary,
  type ProductPlanPriceRow,
  type ProductPlanRow,
} from "./plans";
import {
  archiveProductPlanInputSchema,
  createDraftPlanPriceInputSchema,
  createProductPlanInputSchema,
  publishPlanPriceInputSchema,
  publishProductPlanInputSchema,
  retirePlanPriceInputSchema,
  updateDraftPlanPriceInputSchema,
  updateDraftProductPlanInputSchema,
} from "./schemas";

const uuidSchema = z.string().uuid("Invalid identifier.");

export type PlanPricingFailureCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "MISCONFIGURED"
  | "DATABASE_ERROR";

export type PlanPricingOperationResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: PlanPricingFailureCode;
      error: string;
      fieldErrors?: Record<string, string>;
    };

function validationFailure(
  error: z.ZodError,
  fallbackMessage: string,
): PlanPricingOperationResult<never> {
  return {
    ok: false,
    code: "VALIDATION_ERROR",
    error: error.issues[0]?.message ?? fallbackMessage,
    fieldErrors: extractZodFieldErrors(error),
  };
}

function classifyDatabaseErrorCode(
  error: DatabaseErrorLike | null | undefined,
): PlanPricingFailureCode {
  if (!error?.code) {
    return "DATABASE_ERROR";
  }
  if (error.code === "42501") {
    return "FORBIDDEN";
  }
  if (error.code === "P0002") {
    return "NOT_FOUND";
  }
  if (error.code === "23505" || error.code === "23P01") {
    return "CONFLICT";
  }
  if (error.code === "22023" || error.code === "23514") {
    return "VALIDATION_ERROR";
  }
  return "DATABASE_ERROR";
}

function databaseFailure(
  error: DatabaseErrorLike | null | undefined,
  fallback: string,
): PlanPricingOperationResult<never> {
  const mapped = mapPlatformAdminError(error, fallback);
  const code = classifyDatabaseErrorCode(error);
  return {
    ok: false,
    code,
    error: mapped,
  };
}

async function fetchCatalogProductById(
  supabase: SupabaseClient<Database>,
  productId: string,
): Promise<PlatformCatalogProduct | null> {
  const { data, error } = await supabase
    .from("platform_products")
    .select("id, module_id, name, description, status, created_at, updated_at")
    .eq("id", productId)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return {
    id: data.id,
    moduleId: data.module_id,
    name: data.name,
    description: data.description,
    status: data.status,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

function validateProductSupportsCommercialPlans(
  product: PlatformCatalogProduct | null,
): PlanPricingOperationResult<PlatformCatalogProduct> {
  if (!product) {
    return {
      ok: false,
      code: "NOT_FOUND",
      error: "Target catalog product was not found.",
    };
  }

  const registeredModule = getRegisteredProductModule(product.moduleId);
  if (
    !registeredModule ||
    registeredModule.distribution !== "commercial" ||
    registeredModule.status === "disabled"
  ) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error:
        "Internal reference, disabled, or unregistered modules cannot define commercial plans.",
    };
  }

  return { ok: true, data: product };
}

/**
 * Creates a draft commercial plan for a commercial catalog product (`super_admin` only).
 */
export async function createProductPlan(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PlanSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "product_plan.create",
    targetType: "product_plan",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = createProductPlanInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid plan details.");
  }

  const product = await fetchCatalogProductById(auth.supabase, parsed.data.productId);
  const productCheck = validateProductSupportsCommercialPlans(product);
  if (!productCheck.ok) {
    return productCheck;
  }

  if (productCheck.data.status === "retired") {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Cannot create commercial plans for a retired catalog product.",
    };
  }

  const { data, error } = await auth.supabase.rpc("admin_create_product_plan", {
    p_product_id: parsed.data.productId,
    p_code: parsed.data.code,
    p_name: parsed.data.name,
    p_description: parsed.data.description ?? undefined,
    p_display_order: parsed.data.displayOrder,
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to create draft product plan.");
  }

  return { ok: true, data: buildPlanSummary(data) };
}

/**
 * Partially updates editable metadata on a draft commercial plan (`super_admin`
 * only). Omitted fields preserve existing database values; `description: null`
 * explicitly clears the description.
 */
export async function updateDraftProductPlan(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PlanSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "product_plan.update_draft",
    targetType: "product_plan",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = updateDraftProductPlanInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid plan update details.");
  }

  const rpcArgs: Database["public"]["Functions"]["admin_update_draft_product_plan"]["Args"] = {
    p_plan_id: parsed.data.planId,
    ...(parsed.data.name !== undefined ? { p_name: parsed.data.name } : {}),
    ...(parsed.data.description === null
      ? { p_clear_description: true }
      : parsed.data.description !== undefined
        ? { p_description: parsed.data.description }
        : {}),
    ...(parsed.data.displayOrder !== undefined
      ? { p_display_order: parsed.data.displayOrder }
      : {}),
  };

  const { data, error } = await auth.supabase.rpc("admin_update_draft_product_plan", rpcArgs);

  if (error || !data) {
    return databaseFailure(error, "Unable to update draft product plan.");
  }

  const pricesRes = await auth.supabase.rpc("admin_list_product_plan_prices", {
    p_plan_id: data.id,
  });

  return {
    ok: true,
    data: buildPlanSummary(data, pricesRes.data ?? []),
  };
}

/**
 * Transitions a draft plan to published after verifying catalog and static
 * commercial module eligibility (`super_admin` only).
 */
export async function publishProductPlan(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PlanSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "product_plan.publish",
    targetType: "product_plan",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = publishProductPlanInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid plan identifier.");
  }

  const plansRes = await auth.supabase.rpc("admin_list_product_plans", {});
  if (plansRes.error) {
    return databaseFailure(plansRes.error, "Unable to verify plan before publishing.");
  }

  const targetPlan = (plansRes.data ?? []).find((item) => item.id === parsed.data.planId);
  if (!targetPlan) {
    return { ok: false, code: "NOT_FOUND", error: "The requested product plan was not found." };
  }

  const catalogProduct = await fetchCatalogProductById(auth.supabase, targetPlan.product_id);
  const registeredModule = catalogProduct
    ? getRegisteredProductModule(catalogProduct.moduleId)
    : undefined;

  const eligibility = canPublishPlan({
    plan: targetPlan,
    catalogProduct,
    registeredModule,
  });
  if (!eligibility.allowed) {
    return { ok: false, code: "CONFLICT", error: eligibility.reason };
  }

  const { data, error } = await auth.supabase.rpc("admin_transition_product_plan_status", {
    p_plan_id: parsed.data.planId,
    p_target_status: "published",
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to publish product plan.");
  }

  const pricesRes = await auth.supabase.rpc("admin_list_product_plan_prices", {
    p_plan_id: data.id,
  });

  return { ok: true, data: buildPlanSummary(data, pricesRes.data ?? []) };
}

/**
 * Archives a draft or published plan (`super_admin` only). Existing
 * subscriptions remain intact and continue preserving their snapshots.
 */
export async function archiveProductPlan(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PlanSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "product_plan.archive",
    targetType: "product_plan",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = archiveProductPlanInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid plan identifier.");
  }

  const { data, error } = await auth.supabase.rpc("admin_transition_product_plan_status", {
    p_plan_id: parsed.data.planId,
    p_target_status: "archived",
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to archive product plan.");
  }

  const pricesRes = await auth.supabase.rpc("admin_list_product_plan_prices", {
    p_plan_id: data.id,
  });

  return { ok: true, data: buildPlanSummary(data, pricesRes.data ?? []) };
}

/**
 * Creates a draft versioned price under a commercial plan (`super_admin` only).
 */
export async function createDraftPlanPrice(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PriceSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "plan_price.create",
    targetType: "product_plan_price",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = createDraftPlanPriceInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid draft plan price.");
  }

  const plansRes = await auth.supabase.rpc("admin_list_product_plans", {});
  if (plansRes.error) {
    return databaseFailure(plansRes.error, "Unable to verify parent product plan.");
  }

  const parentPlan = (plansRes.data ?? []).find((item) => item.id === parsed.data.planId);
  if (!parentPlan) {
    return { ok: false, code: "NOT_FOUND", error: "Parent product plan was not found." };
  }

  const product = await fetchCatalogProductById(auth.supabase, parentPlan.product_id);
  const productCheck = validateProductSupportsCommercialPlans(product);
  if (!productCheck.ok) {
    return productCheck;
  }

  if (parentPlan.status === "archived") {
    return {
      ok: false,
      code: "CONFLICT",
      error: "Cannot create prices under an archived product plan.",
    };
  }

  const { data, error } = await auth.supabase.rpc("admin_create_product_plan_price", {
    p_plan_id: parsed.data.planId,
    p_billing_interval: parsed.data.billingInterval,
    p_currency: parsed.data.currency,
    p_unit_amount_minor: parsed.data.unitAmountMinor,
    p_effective_from: parsed.data.effectiveFrom ?? undefined,
    p_effective_until: parsed.data.effectiveUntil ?? undefined,
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to create draft plan price.");
  }

  return { ok: true, data: buildPriceSummary(data) };
}

/**
 * Updates a draft price before publication (`super_admin` only).
 * Published and retired prices are strictly immutable.
 */
export async function updateDraftPlanPrice(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PriceSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "plan_price.update_draft",
    targetType: "product_plan_price",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = updateDraftPlanPriceInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid draft plan price update.");
  }

  const { data, error } = await auth.supabase.rpc("admin_update_draft_product_plan_price", {
    p_price_id: parsed.data.priceId,
    p_billing_interval: parsed.data.billingInterval,
    p_currency: parsed.data.currency,
    p_unit_amount_minor: parsed.data.unitAmountMinor,
    p_effective_from: parsed.data.effectiveFrom ?? undefined,
    p_effective_until: parsed.data.effectiveUntil ?? undefined,
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to update draft plan price.");
  }

  return { ok: true, data: buildPriceSummary(data) };
}

/**
 * Publishes a draft plan price after verifying parent plan, catalog product,
 * and non-overlapping effective period rules (`super_admin` only).
 */
export async function publishPlanPrice(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PriceSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "plan_price.publish",
    targetType: "product_plan_price",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = publishPlanPriceInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid price publish request.");
  }

  const [plansRes, pricesRes] = await Promise.all([
    auth.supabase.rpc("admin_list_product_plans", {}),
    auth.supabase.rpc("admin_list_product_plan_prices", {}),
  ]);

  if (plansRes.error) {
    return databaseFailure(plansRes.error, "Unable to inspect parent plan before publishing.");
  }
  if (pricesRes.error) {
    return databaseFailure(pricesRes.error, "Unable to inspect existing prices before publishing.");
  }

  const allPrices = pricesRes.data ?? [];
  const targetPrice = allPrices.find((item) => item.id === parsed.data.priceId);
  if (!targetPrice) {
    return { ok: false, code: "NOT_FOUND", error: "The requested plan price was not found." };
  }

  const targetPlan = (plansRes.data ?? []).find((item) => item.id === targetPrice.plan_id);
  const catalogProduct = targetPlan
    ? await fetchCatalogProductById(auth.supabase, targetPlan.product_id)
    : null;

  const check = canPublishPrice({
    price: targetPrice,
    plan: targetPlan,
    catalogProduct,
    existingPrices: allPrices.filter((item) => item.plan_id === targetPrice.plan_id),
    effectiveFromOverride: parsed.data.effectiveFrom,
  });
  if (!check.allowed) {
    return { ok: false, code: "CONFLICT", error: check.reason };
  }

  const { data, error } = await auth.supabase.rpc("admin_publish_product_plan_price", {
    p_price_id: parsed.data.priceId,
    p_effective_from: parsed.data.effectiveFrom ?? undefined,
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to publish plan price.");
  }

  return { ok: true, data: buildPriceSummary(data) };
}

/**
 * Retires a draft or published plan price (`super_admin` only).
 * Historical subscriptions bound to that price remain valid with immutable snapshots.
 */
export async function retirePlanPrice(
  rawInput: unknown,
): Promise<PlanPricingOperationResult<PriceSummary>> {
  const auth = await authorizePlatformAdminAction("super_admin", {
    action: "plan_price.retire",
    targetType: "product_plan_price",
  });
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  const parsed = retirePlanPriceInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return validationFailure(parsed.error, "Invalid plan price identifier.");
  }

  const { data, error } = await auth.supabase.rpc("admin_retire_product_plan_price", {
    p_price_id: parsed.data.priceId,
  });

  if (error || !data) {
    return databaseFailure(error, "Unable to retire plan price.");
  }

  return { ok: true, data: buildPriceSummary(data) };
}

/**
 * Lists product plans across the commercial catalog for platform operators
 * and super_admins (`operator` read access allowed).
 */
export async function listAdminProductPlans(options?: {
  productId?: string;
  at?: Date;
}): Promise<PlanPricingOperationResult<PlanSummary[]>> {
  const auth = await authorizePlatformAdminAction("operator");
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  if (options?.productId !== undefined && !uuidSchema.safeParse(options.productId).success) {
    return { ok: false, code: "VALIDATION_ERROR", error: "Invalid catalog product identifier." };
  }

  const [plansRes, pricesRes] = await Promise.all([
    auth.supabase.rpc(
      "admin_list_product_plans",
      options?.productId ? { p_product_id: options.productId } : {},
    ),
    auth.supabase.rpc("admin_list_product_plan_prices", {}),
  ]);

  if (plansRes.error) {
    return databaseFailure(plansRes.error, "Unable to list product plans.");
  }
  if (pricesRes.error) {
    return databaseFailure(pricesRes.error, "Unable to list plan prices.");
  }

  const allPrices = pricesRes.data ?? [];
  const referenceTime = options?.at ?? new Date();
  const summaries = (plansRes.data ?? [])
    .slice()
    .sort((a, b) => a.display_order - b.display_order || a.created_at.localeCompare(b.created_at))
    .map((plan) => buildPlanSummary(plan, allPrices, referenceTime));

  return { ok: true, data: summaries };
}

/**
 * Loads full plan detail including partitioned draft/effective/upcoming/retired
 * prices (`operator` and `super_admin` allowed).
 */
export async function getAdminProductPlanDetail(
  planId: string,
  at: Date = new Date(),
): Promise<PlanPricingOperationResult<PlanDetail>> {
  const auth = await authorizePlatformAdminAction("operator");
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  if (!uuidSchema.safeParse(planId).success) {
    return { ok: false, code: "VALIDATION_ERROR", error: "Invalid product plan identifier." };
  }

  const [plansRes, pricesRes] = await Promise.all([
    auth.supabase.rpc("admin_list_product_plans", {}),
    auth.supabase.rpc("admin_list_product_plan_prices", { p_plan_id: planId }),
  ]);

  if (plansRes.error) {
    return databaseFailure(plansRes.error, "Unable to load product plan.");
  }
  if (pricesRes.error) {
    return databaseFailure(pricesRes.error, "Unable to load plan prices.");
  }

  const plan = (plansRes.data ?? []).find((item) => item.id === planId);
  if (!plan) {
    return { ok: false, code: "NOT_FOUND", error: "Product plan was not found." };
  }

  return {
    ok: true,
    data: buildPlanDetail(plan, pricesRes.data ?? [], at),
  };
}

/**
 * Lists versioned plan prices for platform operators and super_admins.
 */
export async function listAdminPlanPrices(options?: {
  planId?: string;
  at?: Date;
}): Promise<PlanPricingOperationResult<PriceSummary[]>> {
  const auth = await authorizePlatformAdminAction("operator");
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  if (options?.planId !== undefined && !uuidSchema.safeParse(options.planId).success) {
    return { ok: false, code: "VALIDATION_ERROR", error: "Invalid product plan identifier." };
  }

  const { data, error } = await auth.supabase.rpc(
    "admin_list_product_plan_prices",
    options?.planId ? { p_plan_id: options.planId } : {},
  );

  if (error) {
    return databaseFailure(error, "Unable to list plan prices.");
  }

  const referenceTime = options?.at ?? new Date();
  return {
    ok: true,
    data: (data ?? []).map((row) => buildPriceSummary(row, referenceTime)),
  };
}

/**
 * Fetches a single price record for platform operators and super_admins.
 */
export async function getAdminPlanPriceDetail(
  priceId: string,
  at: Date = new Date(),
): Promise<PlanPricingOperationResult<PriceSummary>> {
  const auth = await authorizePlatformAdminAction("operator");
  if (!auth.ok) {
    return { ok: false, code: auth.code, error: auth.error };
  }

  if (!uuidSchema.safeParse(priceId).success) {
    return { ok: false, code: "VALIDATION_ERROR", error: "Invalid plan price identifier." };
  }

  const { data, error } = await auth.supabase.rpc("admin_list_product_plan_prices", {});
  if (error) {
    return databaseFailure(error, "Unable to load plan price.");
  }

  const price = (data ?? []).find((item) => item.id === priceId);
  if (!price) {
    return { ok: false, code: "NOT_FOUND", error: "Plan price was not found." };
  }

  return { ok: true, data: buildPriceSummary(price, at) };
}

/**
 * Lists published commercial plans and effective/upcoming prices visible to
 * authenticated customer users via RLS, additionally filtered against static
 * commercial module definitions.
 */
export async function listCustomerProductPlansAndPrices(options?: {
  productId?: string;
  at?: Date;
}): Promise<PlanPricingOperationResult<PlanDetail[]>> {
  const supabase = await createSupabaseServerClient();
  const user = await getCurrentUser();
  if (!supabase || !user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      error: "Authentication is required to view commercial plans.",
    };
  }

  if (options?.productId !== undefined && !uuidSchema.safeParse(options.productId).success) {
    return { ok: false, code: "VALIDATION_ERROR", error: "Invalid catalog product identifier." };
  }

  let productsQuery = supabase
    .from("platform_products")
    .select("id, module_id, name, description, status, created_at, updated_at")
    .eq("status", "published");
  if (options?.productId) {
    productsQuery = productsQuery.eq("id", options.productId);
  }

  let plansQuery = supabase
    .from("product_plans")
    .select(
      "id, product_id, code, name, description, status, display_order, published_at, archived_at, created_by, created_at, updated_at",
    )
    .eq("status", "published")
    .order("display_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (options?.productId) {
    plansQuery = plansQuery.eq("product_id", options.productId);
  }

  const [productsRes, plansRes, pricesRes] = await Promise.all([
    productsQuery,
    plansQuery,
    supabase
      .from("product_plan_prices")
      .select(
        "id, plan_id, billing_interval, currency, unit_amount_minor, status, effective_from, effective_until, published_at, retired_at, created_by, created_at, updated_at",
      )
      .eq("status", "published")
      .order("currency", { ascending: true })
      .order("billing_interval", { ascending: true }),
  ]);

  if (productsRes.error) {
    return databaseFailure(productsRes.error, "Unable to load published products.");
  }
  if (plansRes.error) {
    return databaseFailure(plansRes.error, "Unable to load published plans.");
  }
  if (pricesRes.error) {
    return databaseFailure(pricesRes.error, "Unable to load published plan prices.");
  }

  const eligibleProductIds = new Set<string>();
  for (const productRow of productsRes.data ?? []) {
    const product: PlatformCatalogProduct = {
      id: productRow.id,
      moduleId: productRow.module_id,
      name: productRow.name,
      description: productRow.description,
      status: productRow.status,
      createdAt: productRow.created_at,
      updatedAt: productRow.updated_at,
    };
    const registeredModule = getRegisteredProductModule(product.moduleId);
    if (
      validateCommercialSubscriptionEligibility({
        product,
        registeredModule,
      }).eligible
    ) {
      eligibleProductIds.add(productRow.id);
    }
  }

  const referenceTime = options?.at ?? new Date();
  const visiblePlans: ProductPlanRow[] = (plansRes.data ?? []).filter((plan) =>
    eligibleProductIds.has(plan.product_id),
  );
  const visiblePlanIds = new Set(visiblePlans.map((plan) => plan.id));
  const visiblePrices: ProductPlanPriceRow[] = (pricesRes.data ?? []).filter((price) =>
    visiblePlanIds.has(price.plan_id),
  );

  return {
    ok: true,
    data: visiblePlans.map((plan) => buildPlanDetail(plan, visiblePrices, referenceTime)),
  };
}
