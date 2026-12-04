import type { Database } from "@/types/database.types";
import type { OrganizationRole } from "../organizations/roles";
import type {
  DatabaseErrorLike,
  OrganizationProductAccessStatus,
  PlatformCatalogProduct,
  ProductModuleManifest,
} from "../platform/contracts";

export type SubscriptionStatus = Database["public"]["Enums"]["subscription_status"];
export type SubscriptionActorType = Database["public"]["Enums"]["subscription_actor_type"];

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  pending: "Pending",
  trialing: "Trialing",
  active: "Active",
  past_due: "Past Due",
  suspended: "Suspended",
  canceled: "Canceled",
  expired: "Expired",
};

export const OPEN_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  "pending",
  "trialing",
  "active",
  "past_due",
  "suspended",
] as const;

export const TERMINAL_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  "canceled",
  "expired",
] as const;

export const ALLOWED_SUBSCRIPTION_TRANSITIONS: Readonly<
  Record<SubscriptionStatus, readonly SubscriptionStatus[]>
> = {
  pending: ["trialing", "active", "canceled", "expired"],
  trialing: ["active", "past_due", "suspended", "canceled", "expired"],
  active: ["past_due", "suspended", "canceled", "expired"],
  past_due: ["active", "suspended", "canceled", "expired"],
  suspended: ["active", "canceled", "expired"],
  canceled: [],
  expired: [],
};

export interface OrganizationSubscriptionRecord {
  id: string;
  organizationId: string;
  productId: string;
  planId: string | null;
  planPriceId: string | null;
  planCodeSnapshot: string | null;
  planNameSnapshot: string | null;
  billingIntervalSnapshot: Database["public"]["Enums"]["billing_interval"] | null;
  currencySnapshot: string | null;
  unitAmountMinorSnapshot: number | null;
  isLegacySubscription: boolean;
  status: SubscriptionStatus;
  startedAt: string | null;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStartsAt: string | null;
  currentPeriodEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  cancelRequestedAt: string | null;
  canceledAt: string | null;
  endedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationSubscriptionEventRecord {
  id: string;
  subscriptionId: string;
  organizationId: string;
  eventType: string;
  previousStatus: SubscriptionStatus | null;
  newStatus: SubscriptionStatus | null;
  actorUserId: string | null;
  actorType: SubscriptionActorType;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface OrganizationSubscriptionWithProduct extends OrganizationSubscriptionRecord {
  moduleId: string | null;
  productName: string;
  productStatus: string | null;
  runtimeAccessStatus: OrganizationProductAccessStatus | null;
}

export function isOpenSubscriptionStatus(status: SubscriptionStatus): boolean {
  return OPEN_SUBSCRIPTION_STATUSES.includes(status);
}

export function isTerminalSubscriptionStatus(status: SubscriptionStatus): boolean {
  return TERMINAL_SUBSCRIPTION_STATUSES.includes(status);
}

export function canViewOrganizationSubscriptions(role: OrganizationRole | null): boolean {
  return role === "owner" || role === "admin" || role === "member";
}

export function canManageOrganizationSubscriptions(role: OrganizationRole | null): boolean {
  return role === "owner" || role === "admin";
}

export function canTransitionSubscription(
  currentStatus: SubscriptionStatus,
  nextStatus: SubscriptionStatus,
): boolean {
  if (currentStatus === nextStatus) {
    return false;
  }
  return ALLOWED_SUBSCRIPTION_TRANSITIONS[currentStatus].includes(nextStatus);
}

export type SubscriptionTransitionValidationResult =
  { valid: true } | { valid: false; reason: string };

/**
 * Validates commercial subscription status transitions without allowing
 * arbitrary terminal resurrection or self-transitions.
 */
export function validateSubscriptionTransition(input: {
  currentStatus: SubscriptionStatus;
  nextStatus: SubscriptionStatus;
  cancelAtPeriodEnd?: boolean;
}): SubscriptionTransitionValidationResult {
  const { currentStatus, nextStatus, cancelAtPeriodEnd } = input;

  if (isTerminalSubscriptionStatus(currentStatus)) {
    return {
      valid: false,
      reason: `Subscription status "${currentStatus}" is terminal and cannot transition.`,
    };
  }

  // Scheduling or reverting period-end cancellation keeps the subscription in its current open state.
  if (currentStatus === nextStatus) {
    if (
      cancelAtPeriodEnd !== undefined &&
      (currentStatus === "trialing" || currentStatus === "active" || currentStatus === "past_due")
    ) {
      return { valid: true };
    }
    return {
      valid: false,
      reason: `Subscription is already in status "${currentStatus}".`,
    };
  }

  if (!canTransitionSubscription(currentStatus, nextStatus)) {
    return {
      valid: false,
      reason: `Subscription cannot transition from "${currentStatus}" to "${nextStatus}".`,
    };
  }

  return { valid: true };
}

export type SubscriptionEligibilityResult =
  | { eligible: true; product: PlatformCatalogProduct; module: ProductModuleManifest }
  | {
      eligible: false;
      reason:
        | "product_missing"
        | "product_not_published"
        | "module_not_installed"
        | "internal_module_not_subscribable"
        | "module_disabled";
      message: string;
    };

/**
 * Enforces commercial product eligibility strictly against both catalog state
 * and static deployment manifests. Internal modules such as Projects never qualify.
 */
export function validateCommercialSubscriptionEligibility(input: {
  product: PlatformCatalogProduct | null | undefined;
  registeredModule: ProductModuleManifest | undefined;
}): SubscriptionEligibilityResult {
  const { product, registeredModule } = input;

  if (!product) {
    return {
      eligible: false,
      reason: "product_missing",
      message: "Target commercial catalog product was not found.",
    };
  }

  if (!registeredModule) {
    return {
      eligible: false,
      reason: "module_not_installed",
      message: `Catalog product "${product.moduleId}" does not match an installed deployment module.`,
    };
  }

  if (registeredModule.distribution === "internal") {
    return {
      eligible: false,
      reason: "internal_module_not_subscribable",
      message: `Internal workspace module "${registeredModule.id}" is included automatically and cannot hold a commercial subscription.`,
    };
  }

  if (registeredModule.status === "disabled") {
    return {
      eligible: false,
      reason: "module_disabled",
      message: `Commercial module "${registeredModule.id}" is disabled in this deployment.`,
    };
  }

  if (product.status !== "published") {
    return {
      eligible: false,
      reason: "product_not_published",
      message: `Catalog product "${product.name}" must be published before accepting subscriptions.`,
    };
  }

  return {
    eligible: true,
    product,
    module: registeredModule,
  };
}

function toTimestampMs(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

/**
 * Verifies lifecycle timestamp ordering and terminal state invariants matching
 * PostgreSQL CHECK constraints.
 */
export function validateSubscriptionTimestamps(input: {
  status: SubscriptionStatus;
  startedAt: string | null;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStartsAt: string | null;
  currentPeriodEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  cancelRequestedAt: string | null;
  canceledAt: string | null;
  endedAt: string | null;
}): SubscriptionTransitionValidationResult {
  const startedMs = toTimestampMs(input.startedAt);
  const trialStartMs = toTimestampMs(input.trialStartsAt);
  const trialEndMs = toTimestampMs(input.trialEndsAt);
  const periodStartMs = toTimestampMs(input.currentPeriodStartsAt);
  const periodEndMs = toTimestampMs(input.currentPeriodEndsAt);
  const cancelRequestMs = toTimestampMs(input.cancelRequestedAt);
  const canceledMs = toTimestampMs(input.canceledAt);
  const endedMs = toTimestampMs(input.endedAt);

  for (const val of [
    startedMs,
    trialStartMs,
    trialEndMs,
    periodStartMs,
    periodEndMs,
    cancelRequestMs,
    canceledMs,
    endedMs,
  ]) {
    if (val !== null && Number.isNaN(val)) {
      return { valid: false, reason: "Subscription contains an invalid ISO timestamp." };
    }
  }

  if (trialEndMs !== null && trialStartMs === null) {
    return { valid: false, reason: "trialEndsAt requires trialStartsAt." };
  }
  if (trialStartMs !== null && trialEndMs !== null && trialEndMs < trialStartMs) {
    return { valid: false, reason: "trialEndsAt cannot precede trialStartsAt." };
  }

  if (
    (periodStartMs === null && periodEndMs !== null) ||
    (periodStartMs !== null && periodEndMs === null)
  ) {
    return {
      valid: false,
      reason: "currentPeriodStartsAt and currentPeriodEndsAt must be set together.",
    };
  }
  if (periodStartMs !== null && periodEndMs !== null && periodEndMs < periodStartMs) {
    return { valid: false, reason: "currentPeriodEndsAt cannot precede currentPeriodStartsAt." };
  }

  if (startedMs !== null && cancelRequestMs !== null && cancelRequestMs < startedMs) {
    return { valid: false, reason: "cancelRequestedAt cannot precede startedAt." };
  }
  if (cancelRequestMs !== null && canceledMs !== null && canceledMs < cancelRequestMs) {
    return { valid: false, reason: "canceledAt cannot precede cancelRequestedAt." };
  }
  if (cancelRequestMs !== null && endedMs !== null && endedMs < cancelRequestMs) {
    return { valid: false, reason: "endedAt cannot precede cancelRequestedAt." };
  }
  if (startedMs !== null && endedMs !== null && endedMs < startedMs) {
    return { valid: false, reason: "endedAt cannot precede startedAt." };
  }

  if (input.cancelAtPeriodEnd && cancelRequestMs === null) {
    return { valid: false, reason: "cancelAtPeriodEnd requires cancelRequestedAt." };
  }
  if (input.cancelAtPeriodEnd && canceledMs !== null) {
    return {
      valid: false,
      reason: "Scheduled cancellation cannot set canceledAt until finalized.",
    };
  }
  if (input.cancelAtPeriodEnd && !["trialing", "active", "past_due"].includes(input.status)) {
    return {
      valid: false,
      reason: `Status "${input.status}" cannot hold a scheduled period-end cancellation.`,
    };
  }
  if (
    !isTerminalSubscriptionStatus(input.status) &&
    !input.cancelAtPeriodEnd &&
    cancelRequestMs !== null
  ) {
    return {
      valid: false,
      reason: "Open subscriptions without scheduled cancellation cannot retain cancelRequestedAt.",
    };
  }

  if (isTerminalSubscriptionStatus(input.status) && endedMs === null) {
    return { valid: false, reason: `Terminal status "${input.status}" requires endedAt.` };
  }
  if (!isTerminalSubscriptionStatus(input.status) && endedMs !== null) {
    return { valid: false, reason: `Open status "${input.status}" cannot set endedAt.` };
  }

  if (input.status === "canceled" && canceledMs === null) {
    return { valid: false, reason: 'Status "canceled" requires canceledAt.' };
  }
  if (input.status !== "canceled" && canceledMs !== null) {
    return { valid: false, reason: "Only canceled subscriptions may set canceledAt." };
  }
  if (input.status === "trialing" && (startedMs === null || trialStartMs === null)) {
    return { valid: false, reason: 'Status "trialing" requires startedAt and trialStartsAt.' };
  }
  if (
    input.status === "active" &&
    (startedMs === null || periodStartMs === null || periodEndMs === null)
  ) {
    return {
      valid: false,
      reason: 'Status "active" requires startedAt and current period timestamps.',
    };
  }
  if ((input.status === "past_due" || input.status === "suspended") && startedMs === null) {
    return { valid: false, reason: `Status "${input.status}" requires startedAt.` };
  }

  return { valid: true };
}

/**
 * Maps PostgreSQL subscription domain errors cleanly without leaking SQL internals.
 */
export function mapSubscriptionError(
  error: DatabaseErrorLike | null | undefined,
  fallback: string = "Unable to complete subscription operation.",
): string {
  if (!error) {
    return fallback;
  }

  const msg = (error.message ?? "").toLowerCase();

  if (msg.includes("published commercial catalog product")) {
    return "Subscriptions require a published commercial catalog product.";
  }

  if (msg.includes("internal modules cannot hold commercial subscriptions")) {
    return "Internal modules cannot hold commercial subscriptions.";
  }

  if (msg.includes("terminal subscription")) {
    return "Canceled and expired subscriptions cannot transition further.";
  }

  if (
    msg.includes("invalid subscription transition") ||
    msg.includes("cannot activate") ||
    msg.includes("same-status update") ||
    msg.includes("unrelated lifecycle timestamps") ||
    msg.includes("scheduled period-end cancellation") ||
    msg.includes("cancellation scheduled") ||
    msg.includes("pending cancellation")
  ) {
    return "The requested subscription lifecycle transition is not permitted.";
  }

  if (msg.includes("append-only")) {
    return "Subscription event history is append-only and cannot be modified.";
  }

  if (msg.includes("metadata failed") || msg.includes("org_sub_event_metadata_valid")) {
    return "Subscription metadata failed shape, size, or sensitive-key validation.";
  }

  if (error.code === "23P01" || msg.includes("no_overlapping_published_prices")) {
    return "A published price already exists for this plan, interval, and currency during that effective window.";
  }

  if (msg.includes("iso 4217") || msg.includes("iso_4217") || msg.includes("currency")) {
    return "Currency must be an active ISO 4217 currency code.";
  }

  if (msg.includes("plan") && msg.includes("published")) {
    return "Subscriptions must reference a published product plan.";
  }

  if (msg.includes("price") && msg.includes("published")) {
    return "Subscriptions must reference a published plan price.";
  }

  if (msg.includes("price") && msg.includes("plan")) {
    return "The selected price does not belong to the selected commercial plan.";
  }

  if (msg.includes("plan") && msg.includes("product")) {
    return "The selected plan does not belong to the selected commercial product.";
  }

  if (msg.includes("effective") && (msg.includes("window") || msg.includes("period"))) {
    return "The selected plan price is not effective for the requested subscription date.";
  }

  if (msg.includes("snapshot") || msg.includes("both plan and price")) {
    return "Subscription commercial plan and price terms must be consistent and immutable.";
  }

  if (error.code === "22023") {
    return "Subscription input failed validation.";
  }

  if (error.code === "23505" || msg.includes("one_open_per_org_product")) {
    return "This organization already has an open subscription for the selected product.";
  }

  if (error.code === "23503") {
    return "The referenced organization or catalog product is protected or does not exist.";
  }

  if (error.code === "23514") {
    return "Subscription lifecycle timestamps violate consistency constraints.";
  }

  if (
    error.code === "42501" ||
    msg.includes("actor identity") ||
    msg.includes("actor lacks") ||
    msg.includes("authenticated session") ||
    msg.includes("active platform administrator")
  ) {
    return "You do not have permission for this subscription operation.";
  }

  if (error.code === "P0002") {
    return "The requested subscription was not found.";
  }

  return fallback;
}
