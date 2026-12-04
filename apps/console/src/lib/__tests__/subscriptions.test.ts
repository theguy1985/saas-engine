import { describe, expect, it } from "vitest";
import { commercialFixtureModuleManifest } from "@/modules/fixtures/commercial-fixture.manifest";
import { projectsModuleManifest } from "@/modules/projects/manifest";
import type { PlatformCatalogProduct } from "../platform/contracts";
import {
  canManageOrganizationSubscriptions,
  canTransitionSubscription,
  canViewOrganizationSubscriptions,
  isOpenSubscriptionStatus,
  isTerminalSubscriptionStatus,
  mapSubscriptionError,
  SUBSCRIPTION_STATUS_LABELS,
  validateCommercialSubscriptionEligibility,
  validateSubscriptionTimestamps,
  validateSubscriptionTransition,
} from "../subscriptions/domain";
import {
  createSubscriptionInputSchema,
  subscriptionEventTypeSchema,
  subscriptionMetadataSchema,
  transitionSubscriptionInputSchema,
} from "../subscriptions/schemas";

const publishedCommercialProduct: PlatformCatalogProduct = {
  id: "11111111-1111-4111-8111-111111111111",
  moduleId: "commercial-fixture",
  name: "Commercial Fixture",
  description: "Commercial module",
  status: "published",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

describe("Subscription schemas & metadata sanitization", () => {
  it("validates subscription inputs and event types strictly", () => {
    expect(
      createSubscriptionInputSchema.safeParse({
        organizationId: "11111111-1111-4111-8111-111111111111",
        productId: "22222222-2222-4222-8222-222222222222",
        initialStatus: "trialing",
        metadata: { source: "internal_seed", trial_days: 14 },
      }).success,
    ).toBe(true);

    expect(
      transitionSubscriptionInputSchema.safeParse({
        subscriptionId: "11111111-1111-4111-8111-111111111111",
        operation: "schedule_cancel",
      }).success,
    ).toBe(true);

    expect(subscriptionEventTypeSchema.safeParse("subscription.trial_started").success).toBe(true);
    expect(subscriptionEventTypeSchema.safeParse("arbitrary.event").success).toBe(false);

    for (const badKey of [
      "access_token",
      "access-token",
      "password",
      "api_key",
      "api-key",
      "X-Api-Key",
      "service_role",
      "service-role",
      "service_role_key",
      "private-key",
      "user.email",
      "email",
      "bearer",
    ]) {
      expect(subscriptionMetadataSchema.safeParse({ [badKey]: "value" }).success).toBe(false);
    }
  });
});

describe("Subscription lifecycle transitions & timestamp coherence", () => {
  it("distinguishes open and terminal states accurately", () => {
    expect(isOpenSubscriptionStatus("pending")).toBe(true);
    expect(isOpenSubscriptionStatus("trialing")).toBe(true);
    expect(isOpenSubscriptionStatus("active")).toBe(true);
    expect(isOpenSubscriptionStatus("past_due")).toBe(true);
    expect(isOpenSubscriptionStatus("suspended")).toBe(true);
    expect(isOpenSubscriptionStatus("canceled")).toBe(false);
    expect(isOpenSubscriptionStatus("expired")).toBe(false);

    expect(isTerminalSubscriptionStatus("canceled")).toBe(true);
    expect(isTerminalSubscriptionStatus("expired")).toBe(true);
    expect(SUBSCRIPTION_STATUS_LABELS.past_due).toBe("Past Due");
  });

  it("enforces valid and invalid subscription state transitions", () => {
    expect(canTransitionSubscription("pending", "trialing")).toBe(true);
    expect(canTransitionSubscription("pending", "active")).toBe(true);
    expect(canTransitionSubscription("pending", "past_due")).toBe(false);

    expect(canTransitionSubscription("trialing", "active")).toBe(true);
    expect(canTransitionSubscription("active", "past_due")).toBe(true);
    expect(canTransitionSubscription("past_due", "active")).toBe(true);
    expect(canTransitionSubscription("suspended", "active")).toBe(true);

    expect(canTransitionSubscription("canceled", "active")).toBe(false);
    expect(canTransitionSubscription("expired", "active")).toBe(false);

    expect(
      validateSubscriptionTransition({
        currentStatus: "active",
        nextStatus: "active",
        cancelAtPeriodEnd: true,
      }).valid,
    ).toBe(true);

    expect(
      validateSubscriptionTransition({
        currentStatus: "active",
        nextStatus: "active",
      }).valid,
    ).toBe(false);

    expect(
      validateSubscriptionTransition({
        currentStatus: "pending",
        nextStatus: "pending",
        cancelAtPeriodEnd: true,
      }).valid,
    ).toBe(false);

    expect(
      validateSubscriptionTransition({
        currentStatus: "suspended",
        nextStatus: "suspended",
        cancelAtPeriodEnd: true,
      }).valid,
    ).toBe(false);

    expect(
      validateSubscriptionTransition({
        currentStatus: "canceled",
        nextStatus: "active",
      }).valid,
    ).toBe(false);
  });

  it("validates timestamp ordering, cancelRequestedAt vs canceledAt separation, and terminal invariants", () => {
    expect(
      validateSubscriptionTimestamps({
        status: "active",
        startedAt: "2026-12-01T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: "2026-12-01T00:00:00Z",
        currentPeriodEndsAt: "2026-12-31T00:00:00Z",
        cancelAtPeriodEnd: false,
        cancelRequestedAt: null,
        canceledAt: null,
        endedAt: null,
      }).valid,
    ).toBe(true);

    // Scheduled cancellation records cancelRequestedAt without setting canceledAt.
    expect(
      validateSubscriptionTimestamps({
        status: "active",
        startedAt: "2026-12-01T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: "2026-12-01T00:00:00Z",
        currentPeriodEndsAt: "2026-12-31T00:00:00Z",
        cancelAtPeriodEnd: true,
        cancelRequestedAt: "2026-12-10T00:00:00Z",
        canceledAt: null,
        endedAt: null,
      }).valid,
    ).toBe(true);

    // Scheduled cancellation MUST NOT set canceledAt prematurely or omit cancelRequestedAt.
    expect(
      validateSubscriptionTimestamps({
        status: "active",
        startedAt: "2026-12-01T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: "2026-12-01T00:00:00Z",
        currentPeriodEndsAt: "2026-12-31T00:00:00Z",
        cancelAtPeriodEnd: true,
        cancelRequestedAt: null,
        canceledAt: "2026-12-10T00:00:00Z",
        endedAt: null,
      }).valid,
    ).toBe(false);

    // trialEndsAt < trialStartsAt rejected
    expect(
      validateSubscriptionTimestamps({
        status: "trialing",
        startedAt: "2026-12-02T00:00:00Z",
        trialStartsAt: "2026-12-05T00:00:00Z",
        trialEndsAt: "2026-12-01T00:00:00Z",
        currentPeriodStartsAt: null,
        currentPeriodEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelRequestedAt: null,
        canceledAt: null,
        endedAt: null,
      }).valid,
    ).toBe(false);

    // currentPeriodEndsAt < currentPeriodStartsAt rejected
    expect(
      validateSubscriptionTimestamps({
        status: "active",
        startedAt: "2026-12-01T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: "2026-12-20T00:00:00Z",
        currentPeriodEndsAt: "2026-12-10T00:00:00Z",
        cancelAtPeriodEnd: false,
        cancelRequestedAt: null,
        canceledAt: null,
        endedAt: null,
      }).valid,
    ).toBe(false);

    // endedAt < startedAt rejected
    expect(
      validateSubscriptionTimestamps({
        status: "expired",
        startedAt: "2026-12-10T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: null,
        currentPeriodEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelRequestedAt: null,
        canceledAt: null,
        endedAt: "2026-12-05T00:00:00Z",
      }).valid,
    ).toBe(false);

    // canceled requires canceledAt + endedAt and canceledAt >= cancelRequestedAt
    expect(
      validateSubscriptionTimestamps({
        status: "canceled",
        startedAt: "2026-12-01T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: null,
        currentPeriodEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelRequestedAt: "2026-12-03T00:00:00Z",
        canceledAt: null,
        endedAt: "2026-12-05T00:00:00Z",
      }).valid,
    ).toBe(false);

    expect(
      validateSubscriptionTimestamps({
        status: "canceled",
        startedAt: "2026-12-01T00:00:00Z",
        trialStartsAt: null,
        trialEndsAt: null,
        currentPeriodStartsAt: null,
        currentPeriodEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelRequestedAt: "2026-12-06T00:00:00Z",
        canceledAt: "2026-12-05T00:00:00Z",
        endedAt: "2026-12-06T00:00:00Z",
      }).valid,
    ).toBe(false);
  });
});

describe("Commercial eligibility, authorization boundaries & error mapping", () => {
  it("allows published commercial products and rejects internal, disabled, or unpublished products", () => {
    expect(
      validateCommercialSubscriptionEligibility({
        product: publishedCommercialProduct,
        registeredModule: commercialFixtureModuleManifest,
      }).eligible,
    ).toBe(true);

    expect(
      validateCommercialSubscriptionEligibility({
        product: { ...publishedCommercialProduct, moduleId: "projects" },
        registeredModule: projectsModuleManifest,
      }),
    ).toMatchObject({ eligible: false, reason: "internal_module_not_subscribable" });

    expect(
      validateCommercialSubscriptionEligibility({
        product: { ...publishedCommercialProduct, status: "draft" },
        registeredModule: commercialFixtureModuleManifest,
      }),
    ).toMatchObject({ eligible: false, reason: "product_not_published" });

    expect(
      validateCommercialSubscriptionEligibility({
        product: publishedCommercialProduct,
        registeredModule: undefined,
      }),
    ).toMatchObject({ eligible: false, reason: "module_not_installed" });

    expect(
      validateCommercialSubscriptionEligibility({
        product: publishedCommercialProduct,
        registeredModule: { ...commercialFixtureModuleManifest, status: "disabled" },
      }),
    ).toMatchObject({ eligible: false, reason: "module_disabled" });
  });

  it("enforces role permissions and maps DB errors without exposing SQL internals", () => {
    expect(canViewOrganizationSubscriptions("owner")).toBe(true);
    expect(canViewOrganizationSubscriptions("admin")).toBe(true);
    expect(canViewOrganizationSubscriptions("member")).toBe(true);
    expect(canViewOrganizationSubscriptions(null)).toBe(false);

    expect(canManageOrganizationSubscriptions("owner")).toBe(true);
    expect(canManageOrganizationSubscriptions("admin")).toBe(true);
    expect(canManageOrganizationSubscriptions("member")).toBe(false);

    expect(mapSubscriptionError({ code: "23505" })).toContain("already has an open subscription");
    expect(mapSubscriptionError({ code: "42501" })).toContain("permission");
    expect(
      mapSubscriptionError({
        code: "22023",
        message: "Subscription event metadata failed shape, size, or sensitive-key validation",
      }),
    ).toContain("sensitive-key validation");
    expect(
      mapSubscriptionError({
        code: "P0001",
        message: "Terminal subscriptions cannot transition cleanly",
      }),
    ).toContain("cannot transition further");
  });
});
