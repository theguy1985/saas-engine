import type { Database } from "@/types/database.types";
import type {
  OrganizationProductAccessStatus,
  PlatformCatalogProduct,
  ProductModuleManifest,
} from "../platform/contracts";
import {
  SUBSCRIPTION_STATUS_LABELS,
  validateCommercialSubscriptionEligibility,
  type OrganizationSubscriptionWithProduct,
  type SubscriptionStatus,
} from "./domain";

export type ProductPlanStatus = Database["public"]["Enums"]["product_plan_status"];
export type PlanPriceStatus = Database["public"]["Enums"]["plan_price_status"];
export type BillingInterval = Database["public"]["Enums"]["billing_interval"];

export type ProductPlanRow = Database["public"]["Tables"]["product_plans"]["Row"];
export type ProductPlanPriceRow = Database["public"]["Tables"]["product_plan_prices"]["Row"];
export type IsoCurrencyRow = Database["public"]["Tables"]["iso_4217_currencies"]["Row"];

export const MAX_UNIT_AMOUNT_MINOR = 100_000_000_000;

export const PLAN_STATUS_LABELS: Record<ProductPlanStatus, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

export const PRICE_STATUS_LABELS: Record<PlanPriceStatus, string> = {
  draft: "Draft",
  published: "Published",
  retired: "Retired",
};

export const BILLING_INTERVAL_LABELS: Record<BillingInterval, string> = {
  monthly: "Monthly",
  annual: "Annual",
};

export const ALLOWED_PLAN_TRANSITIONS: Readonly<
  Record<ProductPlanStatus, readonly ProductPlanStatus[]>
> = {
  draft: ["published", "archived"],
  published: ["archived"],
  archived: [],
};

export const ALLOWED_PRICE_TRANSITIONS: Readonly<
  Record<PlanPriceStatus, readonly PlanPriceStatus[]>
> = {
  draft: ["published", "retired"],
  published: ["retired"],
  retired: [],
};

/**
 * Authoritative ISO 4217 Table A.1 active circulating currency minor-unit map
 * aligned 1:1 with active rows in `public.iso_4217_currencies`.
 *
 * Authoritative Source:
 *   SIX Financial Information (ISO 4217 Maintenance Agency),
 *   List One (`list-one.xml`), edition `2026-09-17`.
 *
 * Inclusion / Exclusion Policy:
 *   - Included (153 active currencies: 16 zero-decimal, 130 two-decimal, 7 three-decimal):
 *     Active circulating national and supranational legal-tender currencies.
 *     Minor-unit exponents strictly match Table A.1 `<CcyMnrUnts>` (never
 *     CLDR/locale display conventions, e.g., AFN/ALL/IRR/KPW/LAK/LBP/MGA/MMK/
 *     RSD/SOS/SYP/YER are all 2 per ISO 4217).
 *   - Excluded:
 *     - Fund codes (`IsFund="true"`: BOV, CHE, CHW, CLF, COU, MXV, USN, UYI, UYW, XAD)
 *     - Precious metals (`XAG`, `XAU`, `XPD`, `XPT`)
 *     - Bond units, IMF/regional accounting units, testing & no-currency codes
 *       (`XBA`..`XBD`, `XDR`, `XSU`, `XTS`, `XUA`, `XXX`)
 *     - Historical / superseded Table A.3 denominations (`ANG` -> `XCG`,
 *       `BGN` -> `EUR`, `CUC`, `HRK`, `SLL`, `ZWL`)
 *     - Non-circulating / duplicate parallel codes (`SVC`, `VED`)
 */
export const SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS: Readonly<Record<string, 0 | 2 | 3>> = {
  AED: 2,
  AFN: 2,
  ALL: 2,
  AMD: 2,
  AOA: 2,
  ARS: 2,
  AUD: 2,
  AWG: 2,
  AZN: 2,
  BAM: 2,
  BBD: 2,
  BDT: 2,
  BHD: 3,
  BIF: 0,
  BMD: 2,
  BND: 2,
  BOB: 2,
  BRL: 2,
  BSD: 2,
  BTN: 2,
  BWP: 2,
  BYN: 2,
  BZD: 2,
  CAD: 2,
  CDF: 2,
  CHF: 2,
  CLP: 0,
  CNY: 2,
  COP: 2,
  CRC: 2,
  CUP: 2,
  CVE: 2,
  CZK: 2,
  DJF: 0,
  DKK: 2,
  DOP: 2,
  DZD: 2,
  EGP: 2,
  ERN: 2,
  ETB: 2,
  EUR: 2,
  FJD: 2,
  FKP: 2,
  GBP: 2,
  GEL: 2,
  GHS: 2,
  GIP: 2,
  GMD: 2,
  GNF: 0,
  GTQ: 2,
  GYD: 2,
  HKD: 2,
  HNL: 2,
  HTG: 2,
  HUF: 2,
  IDR: 2,
  ILS: 2,
  INR: 2,
  IQD: 3,
  IRR: 2,
  ISK: 0,
  JMD: 2,
  JOD: 3,
  JPY: 0,
  KES: 2,
  KGS: 2,
  KHR: 2,
  KMF: 0,
  KPW: 2,
  KRW: 0,
  KWD: 3,
  KYD: 2,
  KZT: 2,
  LAK: 2,
  LBP: 2,
  LKR: 2,
  LRD: 2,
  LSL: 2,
  LYD: 3,
  MAD: 2,
  MDL: 2,
  MGA: 2,
  MKD: 2,
  MMK: 2,
  MNT: 2,
  MOP: 2,
  MRU: 2,
  MUR: 2,
  MVR: 2,
  MWK: 2,
  MXN: 2,
  MYR: 2,
  MZN: 2,
  NAD: 2,
  NGN: 2,
  NIO: 2,
  NOK: 2,
  NPR: 2,
  NZD: 2,
  OMR: 3,
  PAB: 2,
  PEN: 2,
  PGK: 2,
  PHP: 2,
  PKR: 2,
  PLN: 2,
  PYG: 0,
  QAR: 2,
  RON: 2,
  RSD: 2,
  RUB: 2,
  RWF: 0,
  SAR: 2,
  SBD: 2,
  SCR: 2,
  SDG: 2,
  SEK: 2,
  SGD: 2,
  SHP: 2,
  SLE: 2,
  SOS: 2,
  SRD: 2,
  SSP: 2,
  STN: 2,
  SYP: 2,
  SZL: 2,
  THB: 2,
  TJS: 2,
  TMT: 2,
  TND: 3,
  TOP: 2,
  TRY: 2,
  TTD: 2,
  TWD: 2,
  TZS: 2,
  UAH: 2,
  UGX: 0,
  USD: 2,
  UYU: 2,
  UZS: 2,
  VES: 2,
  VND: 0,
  VUV: 0,
  WST: 2,
  XAF: 0,
  XCD: 2,
  XCG: 2,
  XOF: 0,
  XPF: 0,
  YER: 2,
  ZAR: 2,
  ZMW: 2,
  ZWG: 2,
};

export function normalizeCurrencyCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isSupportedIso4217Currency(code: string): boolean {
  const normalized = normalizeCurrencyCode(code);
  return Object.prototype.hasOwnProperty.call(SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS, normalized);
}

export function getCurrencyMinorUnits(currency: string): 0 | 2 | 3 | null {
  const normalized = normalizeCurrencyCode(currency);
  return SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS[normalized] ?? null;
}

/**
 * Formats integer minor-unit monetary amounts cleanly using ISO 4217 decimal
 * exponents (0, 2, or 3) without floating-point arithmetic drift.
 */
export function formatMinorCurrencyAmount(input: {
  unitAmountMinor: number;
  currency: string;
  locale?: string;
}): string {
  const { unitAmountMinor, locale = "en-US" } = input;
  const currency = normalizeCurrencyCode(input.currency);
  const minorUnits = getCurrencyMinorUnits(currency);

  if (
    !Number.isSafeInteger(unitAmountMinor) ||
    unitAmountMinor < 0 ||
    unitAmountMinor > MAX_UNIT_AMOUNT_MINOR
  ) {
    throw new RangeError("Monetary minor amount must be a valid non-negative safe integer.");
  }

  if (minorUnits === null) {
    throw new RangeError(`Unsupported ISO 4217 currency code: ${input.currency}`);
  }

  const minorBig = BigInt(unitAmountMinor);
  const divisor = 10n ** BigInt(minorUnits);
  const whole = minorBig / divisor;
  const remainder = minorBig % divisor;
  const decimalStr =
    minorUnits === 0
      ? whole.toString()
      : `${whole.toString()}.${remainder.toString().padStart(minorUnits, "0")}`;

  // Use Intl.NumberFormat for currency symbol/spacing while keeping exact integer-derived decimal digits.
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: minorUnits,
    maximumFractionDigits: minorUnits,
  }).format(Number(decimalStr));
}

export function canUpdateDraftPlan(plan: Pick<ProductPlanRow, "status">): boolean {
  return plan.status === "draft";
}

export function canArchivePlan(plan: Pick<ProductPlanRow, "status">): boolean {
  return plan.status === "draft" || plan.status === "published";
}

export type PlanLifecycleCheckResult = { allowed: true } | { allowed: false; reason: string };

export function canPublishPlan(input: {
  plan: Pick<ProductPlanRow, "status" | "product_id">;
  catalogProduct: PlatformCatalogProduct | null | undefined;
  registeredModule: ProductModuleManifest | undefined;
}): PlanLifecycleCheckResult {
  const { plan, catalogProduct, registeredModule } = input;

  if (plan.status === "archived") {
    return { allowed: false, reason: "Archived plans cannot be published." };
  }
  if (plan.status === "published") {
    return { allowed: false, reason: "Plan is already published." };
  }

  const eligibility = validateCommercialSubscriptionEligibility({
    product: catalogProduct,
    registeredModule,
  });
  if (!eligibility.eligible) {
    return { allowed: false, reason: eligibility.message };
  }

  if (catalogProduct && catalogProduct.id !== plan.product_id) {
    return { allowed: false, reason: "Plan does not belong to the target catalog product." };
  }

  return { allowed: true };
}

export function canUpdateDraftPrice(price: Pick<ProductPlanPriceRow, "status">): boolean {
  return price.status === "draft";
}

export function canRetirePrice(price: Pick<ProductPlanPriceRow, "status">): boolean {
  return price.status === "draft" || price.status === "published";
}

function parseTimestampMs(value: string | Date): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/**
 * Checks whether a price is published and effective at `at` (`[effective_from, effective_until)`).
 */
export function isPriceEffectiveAt(
  price: Pick<ProductPlanPriceRow, "status" | "effective_from" | "effective_until">,
  at: string | Date = new Date(),
): boolean {
  if (price.status !== "published" || !price.effective_from) {
    return false;
  }

  const atMs = parseTimestampMs(at);
  const fromMs = parseTimestampMs(price.effective_from);
  if (Number.isNaN(atMs) || Number.isNaN(fromMs) || fromMs > atMs) {
    return false;
  }

  if (price.effective_until) {
    const untilMs = parseTimestampMs(price.effective_until);
    if (Number.isNaN(untilMs) || untilMs <= atMs) {
      return false;
    }
  }

  return true;
}

/**
 * Detects half-open `[effectiveFrom, effectiveUntil)` overlaps with existing
 * published prices for the same `(plan_id, billing_interval, currency)` tuple.
 */
export function findOverlappingPublishedPrice(
  candidate: {
    id?: string;
    plan_id: string;
    billing_interval: BillingInterval;
    currency: string;
    effective_from: string;
    effective_until: string | null;
  },
  existingPrices: readonly Pick<
    ProductPlanPriceRow,
    | "id"
    | "plan_id"
    | "billing_interval"
    | "currency"
    | "status"
    | "effective_from"
    | "effective_until"
  >[],
): ProductPlanPriceRow["id"] | null {
  const candStart = parseTimestampMs(candidate.effective_from);
  const candEnd = candidate.effective_until
    ? parseTimestampMs(candidate.effective_until)
    : Number.POSITIVE_INFINITY;
  const candCurrency = normalizeCurrencyCode(candidate.currency);

  if (Number.isNaN(candStart) || Number.isNaN(candEnd) || candEnd <= candStart) {
    return null;
  }

  for (const existing of existingPrices) {
    if (existing.status !== "published" || !existing.effective_from) {
      continue;
    }
    if (candidate.id && existing.id === candidate.id) {
      continue;
    }
    if (
      existing.plan_id !== candidate.plan_id ||
      existing.billing_interval !== candidate.billing_interval ||
      normalizeCurrencyCode(existing.currency) !== candCurrency
    ) {
      continue;
    }

    const existStart = parseTimestampMs(existing.effective_from);
    const existEnd = existing.effective_until
      ? parseTimestampMs(existing.effective_until)
      : Number.POSITIVE_INFINITY;

    if (candStart < existEnd && existStart < candEnd) {
      return existing.id;
    }
  }

  return null;
}

export function canPublishPrice(input: {
  price: ProductPlanPriceRow;
  plan: Pick<ProductPlanRow, "id" | "product_id" | "status"> | null | undefined;
  catalogProduct: PlatformCatalogProduct | null | undefined;
  existingPrices?: readonly ProductPlanPriceRow[];
  effectiveFromOverride?: string | null;
}): PlanLifecycleCheckResult {
  const { price, plan, catalogProduct, existingPrices = [], effectiveFromOverride } = input;

  if (price.status === "retired") {
    return { allowed: false, reason: "Retired prices cannot be published." };
  }
  if (price.status === "published") {
    return { allowed: false, reason: "Price is already published." };
  }
  if (!plan || plan.id !== price.plan_id) {
    return { allowed: false, reason: "Target plan was not found." };
  }
  if (plan.status !== "published") {
    return { allowed: false, reason: "Prices can only be published for a published plan." };
  }
  if (
    !catalogProduct ||
    catalogProduct.id !== plan.product_id ||
    catalogProduct.status !== "published"
  ) {
    return {
      allowed: false,
      reason: "Parent catalog product must be published before publishing prices.",
    };
  }
  if (!isSupportedIso4217Currency(price.currency)) {
    return { allowed: false, reason: `Unsupported ISO 4217 currency code: ${price.currency}.` };
  }

  const resolvedEffectiveFrom =
    effectiveFromOverride ?? price.effective_from ?? new Date().toISOString();
  if (
    price.effective_until &&
    parseTimestampMs(price.effective_until) <= parseTimestampMs(resolvedEffectiveFrom)
  ) {
    return { allowed: false, reason: "effectiveUntil must be strictly after effectiveFrom." };
  }

  const overlapId = findOverlappingPublishedPrice(
    {
      id: price.id,
      plan_id: price.plan_id,
      billing_interval: price.billing_interval,
      currency: price.currency,
      effective_from: resolvedEffectiveFrom,
      effective_until: price.effective_until,
    },
    existingPrices,
  );
  if (overlapId) {
    return {
      allowed: false,
      reason:
        "Another published price already covers an overlapping effective period for this billing interval and currency.",
    };
  }

  return { allowed: true };
}

export type PlanPriceAssociationValidationResult =
  | { valid: true }
  | {
      valid: false;
      reason:
        | "product_ineligible"
        | "plan_missing"
        | "plan_product_mismatch"
        | "plan_not_published"
        | "price_missing"
        | "price_plan_mismatch"
        | "price_not_published"
        | "price_not_effective"
        | "billing_interval_mismatch"
        | "currency_unsupported";
      message: string;
    };

export function validatePlanPriceAssociation(input: {
  product: PlatformCatalogProduct | null | undefined;
  registeredModule: ProductModuleManifest | undefined;
  plan: ProductPlanRow | null | undefined;
  price: ProductPlanPriceRow | null | undefined;
  expectedBillingInterval?: BillingInterval;
  at?: string | Date;
}): PlanPriceAssociationValidationResult {
  const {
    product,
    registeredModule,
    plan,
    price,
    expectedBillingInterval,
    at = new Date(),
  } = input;

  const eligibility = validateCommercialSubscriptionEligibility({
    product,
    registeredModule,
  });
  if (!eligibility.eligible || !product) {
    return {
      valid: false,
      reason: "product_ineligible",
      message: eligibility.eligible ? "Product unavailable." : eligibility.message,
    };
  }

  if (!plan) {
    return {
      valid: false,
      reason: "plan_missing",
      message: "Selected product plan was not found.",
    };
  }
  if (plan.product_id !== product.id) {
    return {
      valid: false,
      reason: "plan_product_mismatch",
      message: "Selected plan does not belong to the chosen product.",
    };
  }
  if (plan.status !== "published") {
    return {
      valid: false,
      reason: "plan_not_published",
      message: "Subscriptions require a published commercial plan.",
    };
  }

  if (!price) {
    return { valid: false, reason: "price_missing", message: "Selected plan price was not found." };
  }
  if (price.plan_id !== plan.id) {
    return {
      valid: false,
      reason: "price_plan_mismatch",
      message: "Selected price does not belong to the chosen plan.",
    };
  }
  if (price.status !== "published") {
    return {
      valid: false,
      reason: "price_not_published",
      message: "Subscriptions require a published plan price version.",
    };
  }
  if (!isPriceEffectiveAt(price, at)) {
    return {
      valid: false,
      reason: "price_not_effective",
      message: "Selected price version is outside its effective period.",
    };
  }
  if (!isSupportedIso4217Currency(price.currency)) {
    return {
      valid: false,
      reason: "currency_unsupported",
      message: `Currency "${price.currency}" is not supported.`,
    };
  }
  if (expectedBillingInterval && price.billing_interval !== expectedBillingInterval) {
    return {
      valid: false,
      reason: "billing_interval_mismatch",
      message: `Selected price interval (${price.billing_interval}) does not match expected interval (${expectedBillingInterval}).`,
    };
  }

  return { valid: true };
}

export interface SubscriptionCommercialSnapshot {
  planId: string;
  planPriceId: string;
  planCodeSnapshot: string;
  planNameSnapshot: string;
  billingIntervalSnapshot: BillingInterval;
  currencySnapshot: string;
  unitAmountMinorSnapshot: number;
}

/**
 * Builds deterministic commercial terms strictly from verified plan & price rows
 * (server/database remains authoritative; never accept client-supplied snapshots).
 */
export function deriveSubscriptionCommercialSnapshot(input: {
  plan: Pick<ProductPlanRow, "id" | "code" | "name">;
  price: Pick<ProductPlanPriceRow, "id" | "billing_interval" | "currency" | "unit_amount_minor">;
}): SubscriptionCommercialSnapshot {
  const currency = normalizeCurrencyCode(input.price.currency);
  if (!isSupportedIso4217Currency(currency)) {
    throw new RangeError(`Unsupported ISO 4217 currency code: ${input.price.currency}`);
  }

  return {
    planId: input.plan.id,
    planPriceId: input.price.id,
    planCodeSnapshot: input.plan.code,
    planNameSnapshot: input.plan.name,
    billingIntervalSnapshot: input.price.billing_interval,
    currencySnapshot: currency,
    unitAmountMinorSnapshot: input.price.unit_amount_minor,
  };
}

// -----------------------------------------------------------------------------
// Stage 3E — UI Read Models
// -----------------------------------------------------------------------------

export interface PriceSummary {
  id: string;
  planId: string;
  billingInterval: BillingInterval;
  billingIntervalLabel: string;
  currency: string;
  unitAmountMinor: number;
  formattedAmount: string;
  status: PlanPriceStatus;
  statusLabel: string;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  publishedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
  isCurrentlyEffective: boolean;
  isUpcomingEffective: boolean;
}

export interface PlanEffectivePricesSummary {
  currentEffectivePrices: PriceSummary[];
  upcomingEffectivePrices: PriceSummary[];
  historicalRetiredPrices: PriceSummary[];
  draftPrices: PriceSummary[];
}

export interface PlanSummary {
  id: string;
  productId: string;
  code: string;
  name: string;
  description: string | null;
  status: ProductPlanStatus;
  statusLabel: string;
  displayOrder: number;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  currentEffectivePriceCount: number;
  totalPriceCount: number;
}

export interface PlanDetail extends PlanSummary {
  prices: PlanEffectivePricesSummary;
}

export interface SubscriptionCommercialSummary {
  subscriptionId: string;
  organizationId: string;
  productId: string;
  moduleId: string | null;
  productName: string;
  status: SubscriptionStatus;
  statusLabel: string;
  runtimeAccessStatus: OrganizationProductAccessStatus | null;
  isLegacySubscription: boolean;
  planId: string | null;
  planPriceId: string | null;
  planCode: string | null;
  planName: string;
  billingInterval: BillingInterval | null;
  billingIntervalLabel: string | null;
  currency: string | null;
  unitAmountMinor: number | null;
  formattedAgreedPrice: string | null;
  agreedTermsSummary: string;
  startedAt: string | null;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStartsAt: string | null;
  currentPeriodEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  cancelRequestedAt: string | null;
  canceledAt: string | null;
  endedAt: string | null;
}

export function buildPriceSummary(row: ProductPlanPriceRow, at: Date = new Date()): PriceSummary {
  const effectiveNow = isPriceEffectiveAt(row, at);
  const atMs = at.getTime();
  const isUpcoming =
    row.status === "published" &&
    row.effective_from !== null &&
    parseTimestampMs(row.effective_from) > atMs;

  return {
    id: row.id,
    planId: row.plan_id,
    billingInterval: row.billing_interval,
    billingIntervalLabel: BILLING_INTERVAL_LABELS[row.billing_interval],
    currency: row.currency,
    unitAmountMinor: row.unit_amount_minor,
    formattedAmount: formatMinorCurrencyAmount({
      unitAmountMinor: row.unit_amount_minor,
      currency: row.currency,
    }),
    status: row.status,
    statusLabel: PRICE_STATUS_LABELS[row.status],
    effectiveFrom: row.effective_from,
    effectiveUntil: row.effective_until,
    publishedAt: row.published_at,
    retiredAt: row.retired_at,
    createdAt: row.created_at,
    isCurrentlyEffective: effectiveNow,
    isUpcomingEffective: isUpcoming,
  };
}

export function partitionPlanPrices(
  prices: readonly ProductPlanPriceRow[],
  at: Date = new Date(),
): PlanEffectivePricesSummary {
  const currentEffectivePrices: PriceSummary[] = [];
  const upcomingEffectivePrices: PriceSummary[] = [];
  const historicalRetiredPrices: PriceSummary[] = [];
  const draftPrices: PriceSummary[] = [];

  for (const row of prices) {
    const summary = buildPriceSummary(row, at);
    if (row.status === "draft") {
      draftPrices.push(summary);
    } else if (row.status === "retired") {
      historicalRetiredPrices.push(summary);
    } else if (summary.isCurrentlyEffective) {
      currentEffectivePrices.push(summary);
    } else if (summary.isUpcomingEffective) {
      upcomingEffectivePrices.push(summary);
    } else {
      // Published price whose effective_until has elapsed acts as historical record.
      historicalRetiredPrices.push(summary);
    }
  }

  return {
    currentEffectivePrices,
    upcomingEffectivePrices,
    historicalRetiredPrices,
    draftPrices,
  };
}

export function buildPlanSummary(
  row: ProductPlanRow,
  prices: readonly ProductPlanPriceRow[] = [],
  at: Date = new Date(),
): PlanSummary {
  const partitioned = partitionPlanPrices(
    prices.filter((price) => price.plan_id === row.id),
    at,
  );

  return {
    id: row.id,
    productId: row.product_id,
    code: row.code,
    name: row.name,
    description: row.description,
    status: row.status,
    statusLabel: PLAN_STATUS_LABELS[row.status],
    displayOrder: row.display_order,
    publishedAt: row.published_at,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    currentEffectivePriceCount: partitioned.currentEffectivePrices.length,
    totalPriceCount: prices.filter((price) => price.plan_id === row.id).length,
  };
}

export function buildPlanDetail(
  row: ProductPlanRow,
  prices: readonly ProductPlanPriceRow[] = [],
  at: Date = new Date(),
): PlanDetail {
  const matching = prices.filter((price) => price.plan_id === row.id);
  return {
    ...buildPlanSummary(row, matching, at),
    prices: partitionPlanPrices(matching, at),
  };
}

export function buildSubscriptionCommercialSummary(
  sub: OrganizationSubscriptionWithProduct,
): SubscriptionCommercialSummary {
  const isLegacy =
    sub.planId === null ||
    sub.planPriceId === null ||
    sub.currencySnapshot === null ||
    sub.unitAmountMinorSnapshot === null ||
    sub.billingIntervalSnapshot === null;

  const formattedAgreedPrice =
    !isLegacy && sub.currencySnapshot && sub.unitAmountMinorSnapshot !== null
      ? formatMinorCurrencyAmount({
          unitAmountMinor: sub.unitAmountMinorSnapshot,
          currency: sub.currencySnapshot,
        })
      : null;

  const billingIntervalLabel = sub.billingIntervalSnapshot
    ? BILLING_INTERVAL_LABELS[sub.billingIntervalSnapshot]
    : null;

  const agreedTermsSummary =
    !isLegacy && formattedAgreedPrice && billingIntervalLabel
      ? `${formattedAgreedPrice} / ${sub.billingIntervalSnapshot === "annual" ? "year" : "month"} (${sub.currencySnapshot})`
      : "Legacy subscription (no plan or price assigned)";

  return {
    subscriptionId: sub.id,
    organizationId: sub.organizationId,
    productId: sub.productId,
    moduleId: sub.moduleId,
    productName: sub.productName,
    status: sub.status,
    statusLabel: SUBSCRIPTION_STATUS_LABELS[sub.status],
    runtimeAccessStatus: sub.runtimeAccessStatus,
    isLegacySubscription: isLegacy,
    planId: sub.planId,
    planPriceId: sub.planPriceId,
    planCode: sub.planCodeSnapshot,
    planName: sub.planNameSnapshot ?? "Legacy Unassigned Plan",
    billingInterval: sub.billingIntervalSnapshot,
    billingIntervalLabel,
    currency: sub.currencySnapshot,
    unitAmountMinor: sub.unitAmountMinorSnapshot,
    formattedAgreedPrice,
    agreedTermsSummary,
    startedAt: sub.startedAt,
    trialStartsAt: sub.trialStartsAt,
    trialEndsAt: sub.trialEndsAt,
    currentPeriodStartsAt: sub.currentPeriodStartsAt,
    currentPeriodEndsAt: sub.currentPeriodEndsAt,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    cancelRequestedAt: sub.cancelRequestedAt,
    canceledAt: sub.canceledAt,
    endedAt: sub.endedAt,
  };
}
