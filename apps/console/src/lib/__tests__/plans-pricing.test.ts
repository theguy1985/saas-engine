import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/types/database.types";

vi.mock("server-only", () => ({}));

const {
  mockAuthorizePlatformAdminAction,
  mockCreateSupabaseServerClient,
  mockGetCurrentUser,
  mockGetActiveOrganizationContext,
} = vi.hoisted(() => ({
  mockAuthorizePlatformAdminAction: vi.fn(),
  mockCreateSupabaseServerClient: vi.fn(),
  mockGetCurrentUser: vi.fn(),
  mockGetActiveOrganizationContext: vi.fn(),
}));

vi.mock("../platform/admin.server", () => ({
  authorizePlatformAdminAction: mockAuthorizePlatformAdminAction,
}));

vi.mock("../supabase/server", () => ({
  createSupabaseServerClient: mockCreateSupabaseServerClient,
}));

vi.mock("../auth/server", () => ({
  getCurrentUser: mockGetCurrentUser,
}));

vi.mock("../organizations/server", () => ({
  getActiveOrganizationContext: mockGetActiveOrganizationContext,
}));

import { mapPlatformAdminError } from "../platform/admin-permissions";
import type { PlatformCatalogProduct, ProductModuleManifest } from "../platform/contracts";
import {
  mapSubscriptionError,
  type OrganizationSubscriptionWithProduct,
} from "../subscriptions/domain";
import {
  ALLOWED_PLAN_TRANSITIONS,
  ALLOWED_PRICE_TRANSITIONS,
  BILLING_INTERVAL_LABELS,
  buildPlanDetail,
  buildPlanSummary,
  buildPriceSummary,
  buildSubscriptionCommercialSummary,
  canArchivePlan,
  canPublishPlan,
  canPublishPrice,
  canRetirePrice,
  canUpdateDraftPlan,
  canUpdateDraftPrice,
  deriveSubscriptionCommercialSnapshot,
  findOverlappingPublishedPrice,
  formatMinorCurrencyAmount,
  getCurrencyMinorUnits,
  isPriceEffectiveAt,
  isSupportedIso4217Currency,
  normalizeCurrencyCode,
  PLAN_STATUS_LABELS,
  PRICE_STATUS_LABELS,
  SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS,
  validatePlanPriceAssociation,
  type ProductPlanPriceRow,
  type ProductPlanRow,
} from "../subscriptions/plans";
import {
  archiveProductPlan,
  createDraftPlanPrice,
  createProductPlan,
  getAdminPlanPriceDetail,
  getAdminProductPlanDetail,
  listAdminPlanPrices,
  listAdminProductPlans,
  listCustomerProductPlansAndPrices,
  publishPlanPrice,
  publishProductPlan,
  retirePlanPrice,
  updateDraftPlanPrice,
  updateDraftProductPlan,
} from "../subscriptions/plans.server";
import {
  archiveProductPlanInputSchema,
  createDraftPlanPriceInputSchema,
  createOrganizationSubscriptionWithPlanInputSchema,
  createProductPlanInputSchema,
  currencyCodeSchema,
  publishPlanPriceInputSchema,
  publishProductPlanInputSchema,
  retirePlanPriceInputSchema,
  unitAmountMinorSchema,
  updateDraftPlanPriceInputSchema,
  updateDraftProductPlanInputSchema,
} from "../subscriptions/schemas";
import {
  createOrganizationSubscription,
  getOrganizationSubscriptionCommercialSummaries,
} from "../subscriptions/server";

const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const PRICE_ID = "44444444-4444-4444-8444-444444444444";
const PRICE_ID_2 = "55555555-5555-4555-8555-555555555555";
const ORG_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_ORG_ID = "77777777-7777-4777-8777-777777777777";
const USER_ID = "88888888-8888-4888-8888-888888888888";

const COMMERCIAL_PRODUCT: PlatformCatalogProduct = {
  id: PRODUCT_ID,
  moduleId: "commercial-fixture",
  name: "Commercial Fixture",
  description: "Commercial subscription offering",
  status: "published",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const COMMERCIAL_MODULE: ProductModuleManifest = {
  id: "commercial-fixture",
  name: "Commercial Fixture",
  description: "Commercial CRM module",
  version: "1.0.0",
  distribution: "commercial",
  baseRoute: "/commercial-fixture",
  icon: "boxes",
  status: "active",
  requiredCapabilities: ["auth", "organizations", "active-organization", "rls-database"],
  navigation: [],
};

const INTERNAL_PROJECTS_MODULE: ProductModuleManifest = {
  id: "projects",
  name: "Projects",
  description: "Internal reference module",
  version: "1.0.0",
  distribution: "internal",
  baseRoute: "/projects",
  icon: "folder-kanban",
  status: "active",
  requiredCapabilities: ["auth", "organizations", "active-organization", "rls-database"],
  navigation: [],
};

function makePlanRow(overrides: Partial<ProductPlanRow> = {}): ProductPlanRow {
  return {
    id: PLAN_ID,
    product_id: PRODUCT_ID,
    code: "pro",
    name: "Pro Plan",
    description: "Growth tier",
    status: "published",
    display_order: 1,
    published_at: "2026-01-02T00:00:00.000Z",
    archived_at: null,
    created_by: USER_ID,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

function makePriceRow(overrides: Partial<ProductPlanPriceRow> = {}): ProductPlanPriceRow {
  return {
    id: PRICE_ID,
    plan_id: PLAN_ID,
    billing_interval: "monthly",
    currency: "USD",
    unit_amount_minor: 4900,
    status: "published",
    effective_from: "2026-01-01T00:00:00.000Z",
    effective_until: null,
    published_at: "2026-01-01T00:00:00.000Z",
    retired_at: null,
    created_by: USER_ID,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeSubscriptionWithProduct(
  overrides: Partial<OrganizationSubscriptionWithProduct> = {},
): OrganizationSubscriptionWithProduct {
  return {
    id: "99999999-9999-4999-8999-999999999999",
    organizationId: ORG_ID,
    productId: PRODUCT_ID,
    planId: PLAN_ID,
    planPriceId: PRICE_ID,
    planCodeSnapshot: "pro",
    planNameSnapshot: "Pro Plan",
    billingIntervalSnapshot: "monthly",
    currencySnapshot: "USD",
    unitAmountMinorSnapshot: 4900,
    isLegacySubscription: false,
    status: "active",
    startedAt: "2026-02-01T00:00:00.000Z",
    trialStartsAt: null,
    trialEndsAt: null,
    currentPeriodStartsAt: "2026-02-01T00:00:00.000Z",
    currentPeriodEndsAt: "2026-03-01T00:00:00.000Z",
    cancelAtPeriodEnd: false,
    cancelRequestedAt: null,
    canceledAt: null,
    endedAt: null,
    createdBy: USER_ID,
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    moduleId: "commercial-fixture",
    productName: "Commercial Fixture",
    productStatus: "published",
    runtimeAccessStatus: null,
    ...overrides,
  };
}

interface RecordedFetchCall {
  path: string;
  method: string;
  body: string | null;
}

function createMockSupabaseClient(
  responder: (req: RecordedFetchCall) => { status?: number; json: unknown },
): { client: SupabaseClient<Database>; calls: RecordedFetchCall[] } {
  const calls: RecordedFetchCall[] = [];
  const customFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : null;
    const call: RecordedFetchCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method,
      body,
    };
    calls.push(call);
    const result = responder(call);
    return new Response(JSON.stringify(result.json), {
      status: result.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };

  const client = createClient<Database>("https://mock.supabase.local", "sb-publishable-test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: customFetch },
  });

  return { client, calls };
}

describe("Stage 3B & 3E — Plans, Versioned Pricing Domain Rules & Minor-Unit Formatting", () => {
  it("exposes authoritative 153 circulating ISO 4217 currency minor units and excludes synthetic/retired codes", () => {
    const entries = Object.entries(SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS);
    expect(entries).toHaveLength(153);
    expect(entries.filter(([, units]) => units === 0)).toHaveLength(16);
    expect(entries.filter(([, units]) => units === 2)).toHaveLength(130);
    expect(entries.filter(([, units]) => units === 3)).toHaveLength(7);

    expect(normalizeCurrencyCode("  usd ")).toBe("USD");
    expect(isSupportedIso4217Currency("usd")).toBe(true);
    expect(isSupportedIso4217Currency("JPY")).toBe(true);
    expect(isSupportedIso4217Currency("BHD")).toBe(true);
    expect(isSupportedIso4217Currency("XTS")).toBe(false);
    expect(isSupportedIso4217Currency("XXX")).toBe(false);
    expect(isSupportedIso4217Currency("XAU")).toBe(false);
    expect(isSupportedIso4217Currency("CLF")).toBe(false);
    expect(isSupportedIso4217Currency("ANG")).toBe(false);
    expect(isSupportedIso4217Currency("BGN")).toBe(false);
    expect(isSupportedIso4217Currency("HRK")).toBe(false);
    expect(isSupportedIso4217Currency("ZZZ")).toBe(false);

    // Regression checks for ISO 4217 Table A.1 exponents (not CLDR cash rounding)
    for (const code of [
      "AFN",
      "ALL",
      "IRR",
      "KPW",
      "LAK",
      "LBP",
      "MGA",
      "MMK",
      "RSD",
      "SOS",
      "SYP",
      "YER",
    ]) {
      expect(isSupportedIso4217Currency(code)).toBe(true);
      expect(getCurrencyMinorUnits(code)).toBe(2);
    }

    expect(getCurrencyMinorUnits("JPY")).toBe(0);
    expect(getCurrencyMinorUnits("USD")).toBe(2);
    expect(getCurrencyMinorUnits("BHD")).toBe(3);
    expect(getCurrencyMinorUnits("BGN")).toBeNull();
    expect(getCurrencyMinorUnits("ZZZ")).toBeNull();
  });

  it("formats 0-, 2-, and 3-decimal integer minor-unit amounts accurately without float division drift", () => {
    const jpy = formatMinorCurrencyAmount({
      unitAmountMinor: 4500,
      currency: "jpy",
      locale: "en-US",
    });
    expect(jpy).toContain("4,500");

    const usd = formatMinorCurrencyAmount({
      unitAmountMinor: 2999,
      currency: "USD",
      locale: "en-US",
    });
    expect(usd).toBe("$29.99");

    // ISO 4217 2-decimal formatting for corrected currencies
    const afn = formatMinorCurrencyAmount({
      unitAmountMinor: 12345,
      currency: "afn",
      locale: "en-US",
    });
    expect(afn).toContain("123.45");

    const allFormatted = formatMinorCurrencyAmount({
      unitAmountMinor: 5005,
      currency: "ALL",
      locale: "en-US",
    });
    expect(allFormatted).toContain("50.05");

    const lbp = formatMinorCurrencyAmount({
      unitAmountMinor: 25050,
      currency: "LBP",
      locale: "en-US",
    });
    expect(lbp).toContain("250.50");

    const freeUsd = formatMinorCurrencyAmount({
      unitAmountMinor: 0,
      currency: "USD",
      locale: "en-US",
    });
    expect(freeUsd).toBe("$0.00");

    const maxPrecision2 = formatMinorCurrencyAmount({
      unitAmountMinor: 10_000_000_005,
      currency: "USD",
      locale: "en-US",
    });
    expect(maxPrecision2).toBe("$100,000,000.05");

    const bhd = formatMinorCurrencyAmount({
      unitAmountMinor: 12505,
      currency: "BHD",
      locale: "en-US",
    });
    expect(bhd).toContain("12.505");

    expect(() =>
      formatMinorCurrencyAmount({ unitAmountMinor: -1, currency: "USD", locale: "en-US" }),
    ).toThrow(/non-negative safe integer/i);

    expect(() =>
      formatMinorCurrencyAmount({ unitAmountMinor: 10.5, currency: "USD", locale: "en-US" }),
    ).toThrow(/non-negative safe integer/i);

    expect(() =>
      formatMinorCurrencyAmount({ unitAmountMinor: 100, currency: "ZZZ", locale: "en-US" }),
    ).toThrow(/Unsupported ISO 4217/i);
  });

  it("enforces plan and price lifecycle state machines and labels", () => {
    expect(PLAN_STATUS_LABELS.published).toBe("Published");
    expect(PRICE_STATUS_LABELS.retired).toBe("Retired");
    expect(BILLING_INTERVAL_LABELS.annual).toBe("Annual");

    expect(ALLOWED_PLAN_TRANSITIONS.draft).toEqual(["published", "archived"]);
    expect(ALLOWED_PLAN_TRANSITIONS.published).toEqual(["archived"]);
    expect(ALLOWED_PLAN_TRANSITIONS.archived).toEqual([]);

    expect(ALLOWED_PRICE_TRANSITIONS.draft).toEqual(["published", "retired"]);
    expect(ALLOWED_PRICE_TRANSITIONS.published).toEqual(["retired"]);
    expect(ALLOWED_PRICE_TRANSITIONS.retired).toEqual([]);

    expect(canUpdateDraftPlan({ status: "draft" })).toBe(true);
    expect(canUpdateDraftPlan({ status: "published" })).toBe(false);
    expect(canArchivePlan({ status: "published" })).toBe(true);
    expect(canArchivePlan({ status: "archived" })).toBe(false);

    expect(canUpdateDraftPrice({ status: "draft" })).toBe(true);
    expect(canUpdateDraftPrice({ status: "published" })).toBe(false);
    expect(canRetirePrice({ status: "published" })).toBe(true);
    expect(canRetirePrice({ status: "retired" })).toBe(false);

    expect(
      canPublishPlan({
        plan: { status: "draft", product_id: PRODUCT_ID },
        catalogProduct: COMMERCIAL_PRODUCT,
        registeredModule: COMMERCIAL_MODULE,
      }),
    ).toEqual({ allowed: true });

    expect(
      canPublishPlan({
        plan: { status: "draft", product_id: PRODUCT_ID },
        catalogProduct: { ...COMMERCIAL_PRODUCT, moduleId: "projects" },
        registeredModule: INTERNAL_PROJECTS_MODULE,
      }).allowed,
    ).toBe(false);

    expect(
      canPublishPlan({
        plan: { status: "draft", product_id: PRODUCT_ID },
        catalogProduct: { ...COMMERCIAL_PRODUCT, status: "draft" },
        registeredModule: COMMERCIAL_MODULE,
      }).allowed,
    ).toBe(false);
  });

  it("validates effective period boundaries, half-open intervals, and GiST overlap detection", () => {
    const start = "2026-05-01T00:00:00.000Z";
    const end = "2026-06-01T00:00:00.000Z";
    const bounded = makePriceRow({ effective_from: start, effective_until: end });

    // [effective_from, effective_until) boundary semantics
    expect(isPriceEffectiveAt(bounded, "2026-04-30T23:59:59.999Z")).toBe(false);
    expect(isPriceEffectiveAt(bounded, start)).toBe(true);
    expect(isPriceEffectiveAt(bounded, "2026-05-15T12:00:00.000Z")).toBe(true);
    expect(isPriceEffectiveAt(bounded, end)).toBe(false);

    expect(isPriceEffectiveAt(makePriceRow({ status: "draft" }), "2026-05-15T00:00:00.000Z")).toBe(
      false,
    );

    // Adjacent contiguous window [end, null) is allowed (no overlap)
    expect(
      findOverlappingPublishedPrice(
        {
          id: PRICE_ID_2,
          plan_id: PLAN_ID,
          billing_interval: "monthly",
          currency: "USD",
          effective_from: end,
          effective_until: null,
        },
        [bounded],
      ),
    ).toBeNull();

    // Overlapping window with different case currency fails
    expect(
      findOverlappingPublishedPrice(
        {
          id: PRICE_ID_2,
          plan_id: PLAN_ID,
          billing_interval: "monthly",
          currency: "usd",
          effective_from: "2026-05-15T00:00:00.000Z",
          effective_until: null,
        },
        [bounded],
      ),
    ).toBe(PRICE_ID);

    // Different billing interval or different currency does not overlap
    expect(
      findOverlappingPublishedPrice(
        {
          id: PRICE_ID_2,
          plan_id: PLAN_ID,
          billing_interval: "annual",
          currency: "USD",
          effective_from: "2026-05-15T00:00:00.000Z",
          effective_until: null,
        },
        [bounded],
      ),
    ).toBeNull();

    expect(
      canPublishPrice({
        price: makePriceRow({
          id: PRICE_ID_2,
          status: "draft",
          effective_from: "2026-05-20T00:00:00.000Z",
          effective_until: null,
        }),
        plan: makePlanRow(),
        catalogProduct: COMMERCIAL_PRODUCT,
        existingPrices: [bounded],
      }).allowed,
    ).toBe(false);
  });

  it("enforces complete plan-price association rules and internal module denial", () => {
    const plan = makePlanRow();
    const price = makePriceRow();

    expect(
      validatePlanPriceAssociation({
        product: COMMERCIAL_PRODUCT,
        registeredModule: COMMERCIAL_MODULE,
        plan,
        price,
        at: "2026-02-01T00:00:00.000Z",
      }),
    ).toEqual({ valid: true });

    expect(
      validatePlanPriceAssociation({
        product: { ...COMMERCIAL_PRODUCT, moduleId: "projects" },
        registeredModule: INTERNAL_PROJECTS_MODULE,
        plan,
        price,
      }),
    ).toMatchObject({ valid: false, reason: "product_ineligible" });

    expect(
      validatePlanPriceAssociation({
        product: COMMERCIAL_PRODUCT,
        registeredModule: COMMERCIAL_MODULE,
        plan: makePlanRow({ product_id: OTHER_PRODUCT_ID }),
        price,
      }),
    ).toMatchObject({ valid: false, reason: "plan_product_mismatch" });

    expect(
      validatePlanPriceAssociation({
        product: COMMERCIAL_PRODUCT,
        registeredModule: COMMERCIAL_MODULE,
        plan: makePlanRow({ status: "archived" }),
        price,
      }),
    ).toMatchObject({ valid: false, reason: "plan_not_published" });

    expect(
      validatePlanPriceAssociation({
        product: COMMERCIAL_PRODUCT,
        registeredModule: COMMERCIAL_MODULE,
        plan,
        price: makePriceRow({ status: "retired" }),
      }),
    ).toMatchObject({ valid: false, reason: "price_not_published" });

    expect(
      validatePlanPriceAssociation({
        product: COMMERCIAL_PRODUCT,
        registeredModule: COMMERCIAL_MODULE,
        plan,
        price: makePriceRow({ effective_from: "2026-07-01T00:00:00.000Z" }),
        at: "2026-06-01T00:00:00.000Z",
      }),
    ).toMatchObject({ valid: false, reason: "price_not_effective" });
  });

  it("preserves historical commercial snapshots, partitioned prices, and legacy compatibility", () => {
    const plan = makePlanRow();
    const retiredPrice = makePriceRow({
      id: PRICE_ID,
      status: "retired",
      unit_amount_minor: 2900,
      effective_until: "2026-03-01T00:00:00.000Z",
    });
    const currentPrice = makePriceRow({
      id: PRICE_ID_2,
      status: "published",
      unit_amount_minor: 4900,
      effective_from: "2026-03-01T00:00:00.000Z",
    });
    const upcomingPrice = makePriceRow({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "published",
      billing_interval: "annual",
      unit_amount_minor: 49000,
      effective_from: "2026-08-01T00:00:00.000Z",
    });
    const draftPrice = makePriceRow({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      status: "draft",
      unit_amount_minor: 5900,
    });

    const detail = buildPlanDetail(
      plan,
      [retiredPrice, currentPrice, upcomingPrice, draftPrice],
      new Date("2026-04-01T00:00:00.000Z"),
    );
    expect(detail.currentEffectivePriceCount).toBe(1);
    expect(detail.totalPriceCount).toBe(4);
    expect(detail.prices.currentEffectivePrices.map((p) => p.id)).toEqual([PRICE_ID_2]);
    expect(detail.prices.upcomingEffectivePrices).toHaveLength(1);
    expect(detail.prices.historicalRetiredPrices).toHaveLength(1);
    expect(detail.prices.draftPrices).toHaveLength(1);

    const summary = buildPlanSummary(plan, [currentPrice], new Date("2026-04-01T00:00:00.000Z"));
    expect(summary.statusLabel).toBe("Published");

    const priceSummary = buildPriceSummary(currentPrice, new Date("2026-04-01T00:00:00.000Z"));
    expect(priceSummary.formattedAmount).toBe("$49.00");

    // Existing subscription keeps its historical $29.00 snapshot despite new $49.00 price!
    const snapshot = deriveSubscriptionCommercialSnapshot({
      plan,
      price: retiredPrice,
    });
    expect(snapshot.unitAmountMinorSnapshot).toBe(2900);

    const commercialSummary = buildSubscriptionCommercialSummary(
      makeSubscriptionWithProduct({
        unitAmountMinorSnapshot: 2900,
        runtimeAccessStatus: "revoked",
      }),
    );
    expect(commercialSummary.isLegacySubscription).toBe(false);
    expect(commercialSummary.formattedAgreedPrice).toBe("$29.00");
    expect(commercialSummary.agreedTermsSummary).toContain("month");
    expect(commercialSummary.runtimeAccessStatus).toBe("revoked");

    // Legacy 04.1 subscription without plan/price handles display gracefully
    const legacySummary = buildSubscriptionCommercialSummary(
      makeSubscriptionWithProduct({
        planId: null,
        planPriceId: null,
        planCodeSnapshot: null,
        planNameSnapshot: null,
        billingIntervalSnapshot: null,
        currencySnapshot: null,
        unitAmountMinorSnapshot: null,
        isLegacySubscription: true,
      }),
    );
    expect(legacySummary.isLegacySubscription).toBe(true);
    expect(legacySummary.formattedAgreedPrice).toBeNull();
    expect(legacySummary.agreedTermsSummary).toContain("Legacy");
  });

  it("maps SQL plan/price/GiST/ISO errors cleanly in both domain and platform helpers", () => {
    expect(
      mapSubscriptionError({ code: "23P01", message: "no_overlapping_published_prices" }),
    ).toContain("effective window");
    expect(
      mapSubscriptionError({ code: "22023", message: "Currency ZZZ is not active ISO 4217" }),
    ).toContain("ISO 4217");
    expect(
      mapPlatformAdminError({ code: "23P01", message: "no_overlapping_published_prices" }),
    ).toContain("effective window");
    expect(mapPlatformAdminError({ message: "Only draft plan prices may be modified" })).toContain(
      "Only draft plan prices",
    );
  });
});

describe("Stage 3C — Strict Zod Validation Schemas", () => {
  it("normalizes valid plan and price inputs and rejects bad formats, negatives, floats, and unknown keys", () => {
    const planOk = createProductPlanInputSchema.safeParse({
      productId: PRODUCT_ID,
      code: "  Pro-Tier_1 ",
      name: "  Pro Tier  ",
      description: "   ",
      displayOrder: 2,
    });
    expect(planOk.success).toBe(true);
    if (planOk.success) {
      expect(planOk.data.code).toBe("pro-tier_1");
      expect(planOk.data.name).toBe("Pro Tier");
      expect(planOk.data.description).toBeNull();
    }

    expect(
      createProductPlanInputSchema.safeParse({
        productId: PRODUCT_ID,
        code: "bad code!",
        name: "Bad",
      }).success,
    ).toBe(false);

    // Unknown field injection rejected by .strict()
    expect(
      updateDraftProductPlanInputSchema.safeParse({
        planId: PLAN_ID,
        name: "Pro",
        status: "published",
      }).success,
    ).toBe(false);

    // Partial draft plan update contract: preserves undefined fields, explicit null clears description, empty update rejected
    expect(updateDraftProductPlanInputSchema.safeParse({ planId: PLAN_ID }).success).toBe(false);
    const nameOnlyPatch = updateDraftProductPlanInputSchema.safeParse({
      planId: PLAN_ID,
      name: "  Renamed  ",
    });
    expect(nameOnlyPatch.success).toBe(true);
    if (nameOnlyPatch.success) {
      expect(nameOnlyPatch.data).toEqual({ planId: PLAN_ID, name: "Renamed" });
      expect("description" in nameOnlyPatch.data).toBe(false);
      expect("displayOrder" in nameOnlyPatch.data).toBe(false);
    }

    const clearDescPatch = updateDraftProductPlanInputSchema.safeParse({
      planId: PLAN_ID,
      description: null,
    });
    expect(clearDescPatch.success).toBe(true);
    if (clearDescPatch.success) {
      expect(clearDescPatch.data.description).toBeNull();
    }

    const orderOnlyPatch = updateDraftProductPlanInputSchema.safeParse({
      planId: PLAN_ID,
      displayOrder: 5,
    });
    expect(orderOnlyPatch.success).toBe(true);
    if (orderOnlyPatch.success) {
      expect(orderOnlyPatch.data.displayOrder).toBe(5);
      expect(orderOnlyPatch.data.name).toBeUndefined();
    }

    // Subscription creation omitted initialStatus defaults to "pending"
    const subDefaultStatus = createOrganizationSubscriptionWithPlanInputSchema.safeParse({
      organizationId: ORG_ID,
      productId: PRODUCT_ID,
      planId: PLAN_ID,
      planPriceId: PRICE_ID,
    });
    expect(subDefaultStatus.success).toBe(true);
    if (subDefaultStatus.success) {
      expect(subDefaultStatus.data.initialStatus).toBe("pending");
    }

    expect(currencyCodeSchema.parse("  gbp ")).toBe("GBP");
    expect(currencyCodeSchema.parse(" afn ")).toBe("AFN");
    expect(currencyCodeSchema.safeParse("ZZZ").success).toBe(false);
    expect(currencyCodeSchema.safeParse("ANG").success).toBe(false);
    expect(currencyCodeSchema.safeParse("BGN").success).toBe(false);
    expect(currencyCodeSchema.safeParse("US1").success).toBe(false);

    expect(unitAmountMinorSchema.safeParse(0).success).toBe(true);
    expect(unitAmountMinorSchema.safeParse(19.99).success).toBe(false);
    expect(unitAmountMinorSchema.safeParse(-10).success).toBe(false);

    expect(
      createDraftPlanPriceInputSchema.safeParse({
        planId: PLAN_ID,
        billingInterval: "monthly",
        currency: "usd",
        unitAmountMinor: 1900,
        effectiveFrom: "2026-06-01T00:00:00.000Z",
        effectiveUntil: "2026-05-01T00:00:00.000Z",
      }).success,
    ).toBe(false);

    expect(
      updateDraftPlanPriceInputSchema.safeParse({
        priceId: PRICE_ID,
        billingInterval: "annual",
        currency: "JPY",
        unitAmountMinor: 12000,
        effectiveFrom: "2026-05-01",
      }).success,
    ).toBe(false);

    expect(publishProductPlanInputSchema.safeParse({ planId: PLAN_ID }).success).toBe(true);
    expect(archiveProductPlanInputSchema.safeParse({ planId: PLAN_ID }).success).toBe(true);
    expect(publishPlanPriceInputSchema.safeParse({ priceId: PRICE_ID }).success).toBe(true);
    expect(retirePlanPriceInputSchema.safeParse({ priceId: PRICE_ID }).success).toBe(true);

    // Reject forged actor/snapshot keys on subscription creation
    expect(
      createOrganizationSubscriptionWithPlanInputSchema.safeParse({
        organizationId: ORG_ID,
        productId: PRODUCT_ID,
        planId: PLAN_ID,
        planPriceId: PRICE_ID,
        actorUserId: USER_ID,
      }).success,
    ).toBe(false);

    expect(
      createOrganizationSubscriptionWithPlanInputSchema.safeParse({
        organizationId: ORG_ID,
        productId: PRODUCT_ID,
        planId: PLAN_ID,
        planPriceId: PRICE_ID,
        unitAmountMinorSnapshot: 0,
      }).success,
    ).toBe(false);
  });
});

describe("Stage 3D — Server Operations Authorization & Security Boundaries", () => {
  const originalFixtureFlag = process.env.ENABLE_COMMERCIAL_TEST_FIXTURE;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENABLE_COMMERCIAL_TEST_FIXTURE = "1";
  });

  afterEach(() => {
    if (originalFixtureFlag === undefined) {
      delete process.env.ENABLE_COMMERCIAL_TEST_FIXTURE;
    } else {
      process.env.ENABLE_COMMERCIAL_TEST_FIXTURE = originalFixtureFlag;
    }
  });

  it("blocks unauthenticated and unauthorized platform admin writes cleanly", async () => {
    mockAuthorizePlatformAdminAction.mockResolvedValue({
      ok: false,
      code: "UNAUTHENTICATED",
      error: "Your session has expired.",
    });

    const unauth = await createProductPlan({
      productId: PRODUCT_ID,
      code: "starter",
      name: "Starter",
    });
    expect(unauth).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });

    mockAuthorizePlatformAdminAction.mockResolvedValue({
      ok: false,
      code: "FORBIDDEN",
      error: "This operation requires the super_admin role.",
    });

    const opsWrite = await createDraftPlanPrice({
      planId: PLAN_ID,
      billingInterval: "monthly",
      currency: "USD",
      unitAmountMinor: 1000,
    });
    expect(opsWrite).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(mockAuthorizePlatformAdminAction).toHaveBeenCalledWith(
      "super_admin",
      expect.any(Object),
    );
  });

  it("rejects internal projects module on createProductPlan even for super_admin", async () => {
    const { client, calls } = createMockSupabaseClient((req) => {
      if (req.path.startsWith("/rest/v1/platform_products")) {
        return {
          json: [
            {
              id: PRODUCT_ID,
              module_id: "projects",
              name: "Projects",
              description: null,
              status: "published",
              created_at: "2026-01-01T00:00:00.000Z",
              updated_at: "2026-01-01T00:00:00.000Z",
            },
          ],
        };
      }
      return { status: 500, json: { message: "unexpected rpc" } };
    });

    mockAuthorizePlatformAdminAction.mockResolvedValue({
      ok: true,
      user: { id: USER_ID, email: "admin@example.com" },
      admin: { adminRole: "super_admin", isPlatformAdmin: true },
      supabase: client,
    });

    const result = await createProductPlan({
      productId: PRODUCT_ID,
      code: "projects-paid",
      name: "Invalid Internal Plan",
    });
    expect(result).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(calls.some((c) => c.path.includes("/rpc/admin_create_product_plan"))).toBe(false);
  });

  it("executes operator reads and super_admin plan/price lifecycle operations through RPCs safely", async () => {
    const plan = makePlanRow({ status: "draft" });
    const publishedPlan = makePlanRow({ status: "published" });
    const draftPrice = makePriceRow({ status: "draft" });
    const publishedPrice = makePriceRow({ status: "published" });
    let planPublished = false;
    let pricePublished = false;

    const { client, calls } = createMockSupabaseClient((req) => {
      if (req.path.startsWith("/rest/v1/platform_products")) {
        return {
          json: [
            {
              id: COMMERCIAL_PRODUCT.id,
              module_id: COMMERCIAL_PRODUCT.moduleId,
              name: COMMERCIAL_PRODUCT.name,
              description: COMMERCIAL_PRODUCT.description,
              status: COMMERCIAL_PRODUCT.status,
              created_at: COMMERCIAL_PRODUCT.createdAt,
              updated_at: COMMERCIAL_PRODUCT.updatedAt,
            },
          ],
        };
      }
      if (req.path.includes("/rpc/admin_create_product_plan_price")) {
        return { json: draftPrice };
      }
      if (req.path.includes("/rpc/admin_create_product_plan")) {
        return { json: plan };
      }
      if (req.path.includes("/rpc/admin_update_draft_product_plan_price")) {
        return { json: { ...draftPrice, unit_amount_minor: 5900 } };
      }
      if (req.path.includes("/rpc/admin_update_draft_product_plan")) {
        return { json: { ...plan, name: "Pro Plus" } };
      }
      if (req.path.includes("/rpc/admin_transition_product_plan_status")) {
        planPublished = true;
        return { json: publishedPlan };
      }
      if (req.path.includes("/rpc/admin_publish_product_plan_price")) {
        pricePublished = true;
        return { json: publishedPrice };
      }
      if (req.path.includes("/rpc/admin_retire_product_plan_price")) {
        return { json: { ...publishedPrice, status: "retired" } };
      }
      if (req.path.includes("/rpc/admin_list_product_plans")) {
        return { json: [planPublished ? publishedPlan : plan] };
      }
      if (req.path.includes("/rpc/admin_list_product_plan_prices")) {
        return { json: [pricePublished ? publishedPrice : draftPrice] };
      }
      return { status: 404, json: { message: "not found" } };
    });

    mockAuthorizePlatformAdminAction.mockResolvedValue({
      ok: true,
      user: { id: USER_ID, email: "admin@example.com" },
      admin: { adminRole: "super_admin", isPlatformAdmin: true },
      supabase: client,
    });

    const createdPlan = await createProductPlan({
      productId: PRODUCT_ID,
      code: "pro",
      name: "Pro Plan",
      displayOrder: 1,
    });
    expect(createdPlan).toMatchObject({ ok: true, data: { code: "pro", status: "draft" } });

    const emptyUpdate = await updateDraftProductPlan({ planId: PLAN_ID });
    expect(emptyUpdate).toMatchObject({ ok: false, code: "VALIDATION_ERROR" });

    const updatedPlan = await updateDraftProductPlan({
      planId: PLAN_ID,
      name: "Pro Plus",
    });
    expect(updatedPlan).toMatchObject({ ok: true, data: { name: "Pro Plus" } });
    const updateCall = calls.find((c) => c.path.includes("/rpc/admin_update_draft_product_plan"));
    expect(updateCall?.body).toBeTruthy();
    const parsedUpdateBody = JSON.parse(updateCall!.body!);
    expect(parsedUpdateBody).toEqual({
      p_plan_id: PLAN_ID,
      p_name: "Pro Plus",
    });

    await updateDraftProductPlan({ planId: PLAN_ID, description: null });
    const clearCall = calls
      .filter((c) => c.path.includes("/rpc/admin_update_draft_product_plan"))
      .at(-1);
    expect(JSON.parse(clearCall!.body!)).toEqual({
      p_plan_id: PLAN_ID,
      p_clear_description: true,
    });

    expect(await publishProductPlan({ planId: PLAN_ID })).toMatchObject({
      ok: true,
      data: { status: "published" },
    });

    const draftCreate = await createDraftPlanPrice({
      planId: PLAN_ID,
      billingInterval: "monthly",
      currency: " usd ",
      unitAmountMinor: 4900,
    });
    expect(draftCreate).toMatchObject({ ok: true, data: { currency: "USD" } });

    mockAuthorizePlatformAdminAction.mockResolvedValue({
      ok: true,
      user: { id: USER_ID, email: "op@example.com" },
      admin: { adminRole: "operator", isPlatformAdmin: true },
      supabase: client,
    });
    const opListPlans = await listAdminProductPlans({ productId: PRODUCT_ID });
    expect(opListPlans).toMatchObject({ ok: true });
    expect(await getAdminProductPlanDetail(PLAN_ID)).toMatchObject({ ok: true });
    expect(await listAdminPlanPrices({ planId: PLAN_ID })).toMatchObject({ ok: true });
    expect(await getAdminPlanPriceDetail(PRICE_ID)).toMatchObject({ ok: true });

    mockAuthorizePlatformAdminAction.mockResolvedValue({
      ok: true,
      user: { id: USER_ID, email: "admin@example.com" },
      admin: { adminRole: "super_admin", isPlatformAdmin: true },
      supabase: client,
    });
    expect(
      await updateDraftPlanPrice({
        priceId: PRICE_ID,
        billingInterval: "monthly",
        currency: "usd",
        unitAmountMinor: 5900,
      }),
    ).toMatchObject({ ok: true, data: { unitAmountMinor: 5900, currency: "USD" } });

    expect(await publishPlanPrice({ priceId: PRICE_ID })).toMatchObject({
      ok: true,
      data: { status: "published" },
    });
    expect(await retirePlanPrice({ priceId: PRICE_ID })).toMatchObject({
      ok: true,
      data: { status: "retired" },
    });
    expect(await archiveProductPlan({ planId: PLAN_ID })).toMatchObject({
      ok: true,
    });
    expect(await publishProductPlan({ planId: PLAN_ID })).toMatchObject({ ok: false });
    expect(calls.some((c) => c.path.includes("organization_product_access"))).toBe(false);
  });

  it("enforces authenticated customer visibility and rejects non-owner/wrong-org subscription creation", async () => {
    mockGetActiveOrganizationContext.mockResolvedValue({
      authenticated: true,
      user: { id: USER_ID, email: "member@example.com" },
      status: "resolved",
      activeOrganization: {
        id: ORG_ID,
        name: "Acme",
        slug: "acme",
        role: "member",
      },
      organizations: [
        {
          id: ORG_ID,
          name: "Acme",
          slug: "acme",
          role: "member",
        },
      ],
    });

    const memberDenied = await createOrganizationSubscription({
      organizationId: ORG_ID,
      productId: PRODUCT_ID,
      planId: PLAN_ID,
      planPriceId: PRICE_ID,
    });
    expect(memberDenied).toMatchObject({ ok: false, code: "FORBIDDEN" });

    // Mismatched active organization context rejected
    mockGetActiveOrganizationContext.mockResolvedValue({
      authenticated: true,
      user: { id: USER_ID, email: "owner@example.com" },
      status: "resolved",
      activeOrganization: {
        id: ORG_ID,
        name: "Acme",
        slug: "acme",
        role: "owner",
      },
      organizations: [
        { id: ORG_ID, name: "Acme", slug: "acme", role: "owner" },
        { id: OTHER_ORG_ID, name: "Beta", slug: "beta", role: "owner" },
      ],
    });

    const wrongActiveOrg = await createOrganizationSubscription({
      organizationId: OTHER_ORG_ID,
      productId: PRODUCT_ID,
      planId: PLAN_ID,
      planPriceId: PRICE_ID,
    });
    expect(wrongActiveOrg).toMatchObject({ ok: false, code: "FORBIDDEN" });

    // Owner in matching active org creates subscription cleanly without modifying product access
    const { client, calls } = createMockSupabaseClient((req) => {
      if (req.path.startsWith("/rest/v1/platform_products")) {
        return {
          json: [
            {
              id: COMMERCIAL_PRODUCT.id,
              module_id: COMMERCIAL_PRODUCT.moduleId,
              name: COMMERCIAL_PRODUCT.name,
              description: COMMERCIAL_PRODUCT.description,
              status: COMMERCIAL_PRODUCT.status,
              created_at: COMMERCIAL_PRODUCT.createdAt,
              updated_at: COMMERCIAL_PRODUCT.updatedAt,
            },
          ],
        };
      }
      if (req.path.startsWith("/rest/v1/product_plans")) {
        return { json: [makePlanRow()] };
      }
      if (req.path.startsWith("/rest/v1/product_plan_prices")) {
        return { json: [makePriceRow()] };
      }
      if (req.path.startsWith("/rest/v1/organization_product_access")) {
        return { json: [] };
      }
      if (req.path.includes("/rpc/create_organization_subscription")) {
        return {
          json: {
            id: "99999999-9999-4999-8999-999999999999",
            organization_id: ORG_ID,
            product_id: PRODUCT_ID,
            plan_id: PLAN_ID,
            plan_price_id: PRICE_ID,
            plan_code_snapshot: "pro",
            plan_name_snapshot: "Pro Plan",
            billing_interval_snapshot: "monthly",
            currency_snapshot: "USD",
            unit_amount_minor_snapshot: 4900,
            status: "active",
            started_at: "2026-02-01T00:00:00.000Z",
            trial_starts_at: null,
            trial_ends_at: null,
            current_period_starts_at: "2026-02-01T00:00:00.000Z",
            current_period_ends_at: "2026-03-01T00:00:00.000Z",
            cancel_at_period_end: false,
            cancel_requested_at: null,
            canceled_at: null,
            ended_at: null,
            created_by: USER_ID,
            created_at: "2026-02-01T00:00:00.000Z",
            updated_at: "2026-02-01T00:00:00.000Z",
          },
        };
      }
      if (req.path.startsWith("/rest/v1/organization_subscriptions")) {
        return {
          json: [
            {
              ...makeSubscriptionWithProduct(),
              id: "99999999-9999-4999-8999-999999999999",
              organization_id: ORG_ID,
              product_id: PRODUCT_ID,
              plan_id: PLAN_ID,
              plan_price_id: PRICE_ID,
              plan_code_snapshot: "pro",
              plan_name_snapshot: "Pro Plan",
              billing_interval_snapshot: "monthly",
              currency_snapshot: "USD",
              unit_amount_minor_snapshot: 4900,
              status: "active",
              started_at: "2026-02-01T00:00:00.000Z",
              trial_starts_at: null,
              trial_ends_at: null,
              current_period_starts_at: "2026-02-01T00:00:00.000Z",
              current_period_ends_at: "2026-03-01T00:00:00.000Z",
              cancel_at_period_end: false,
              cancel_requested_at: null,
              canceled_at: null,
              ended_at: null,
              created_by: USER_ID,
              created_at: "2026-02-01T00:00:00.000Z",
              updated_at: "2026-02-01T00:00:00.000Z",
              platform_products: {
                id: PRODUCT_ID,
                module_id: "commercial-fixture",
                name: "Commercial Fixture",
                status: "published",
              },
            },
          ],
        };
      }
      return { status: 404, json: { message: "not found" } };
    });

    mockCreateSupabaseServerClient.mockResolvedValue(client);
    mockGetCurrentUser.mockResolvedValue({ id: USER_ID, email: "owner@example.com" });

    // Owner omitting initialStatus creates a "pending" subscription without touching organization_product_access
    const created = await createOrganizationSubscription({
      organizationId: ORG_ID,
      productId: PRODUCT_ID,
      planId: PLAN_ID,
      planPriceId: PRICE_ID,
    });

    expect(created).toMatchObject({
      ok: true,
      data: {
        planCodeSnapshot: "pro",
        currencySnapshot: "USD",
        unitAmountMinorSnapshot: 4900,
        isLegacySubscription: false,
        runtimeAccessStatus: null,
      },
    });

    const subRpcCall = calls.find((c) => c.path.includes("/rpc/create_organization_subscription"));
    expect(JSON.parse(subRpcCall!.body!)).toMatchObject({
      p_organization_id: ORG_ID,
      p_product_id: PRODUCT_ID,
      p_plan_id: PLAN_ID,
      p_plan_price_id: PRICE_ID,
      p_initial_status: "pending",
    });

    // Verify ZERO writes occurred to organization_product_access
    expect(
      calls.some(
        (c) =>
          c.path.includes("organization_product_access") &&
          c.method !== "GET" &&
          c.method !== "HEAD",
      ),
    ).toBe(false);

    // Verify customer catalog reader filters out projects & returns published commercial plans
    const customerPlans = await listCustomerProductPlansAndPrices({
      productId: PRODUCT_ID,
      at: new Date("2026-04-01T00:00:00.000Z"),
    });
    expect(customerPlans).toMatchObject({ ok: true });
    if (customerPlans.ok) {
      expect(customerPlans.data).toHaveLength(1);
      expect(customerPlans.data[0]?.prices.currentEffectivePrices).toHaveLength(1);
    }

    const commercialSummaries = await getOrganizationSubscriptionCommercialSummaries({
      organizationId: ORG_ID,
      supabase: client,
      user: {
        id: USER_ID,
        email: "owner@example.com",
        emailConfirmedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    expect(commercialSummaries).toHaveLength(1);
    expect(commercialSummaries[0]?.formattedAgreedPrice).toBe("$49.00");
  });
});
