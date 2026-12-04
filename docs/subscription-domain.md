# Subscription Domain Model

[← Back to Documentation Catalogue](README.md)

This guide documents **Milestone 04.1** — the provider-independent, organization-owned commercial subscription domain (`public.organization_subscriptions`) and its append-only lifecycle history (`public.organization_subscription_events`).

> **Scope Note:** Milestone 04.1 establishes the commercial domain and PostgreSQL foundation only. Payment processing, checkout, pricing plans, invoices, refunds, taxes, coupons, usage metering, provider webhooks, and automated subscription-to-access synchronization belong to later milestones.

---

## 1. Domain Purpose

`organization_subscriptions` captures the **commercial relationship** between a customer organization and a published commercial catalog product (`public.platform_products`). It is intentionally decoupled from runtime product availability (`public.organization_product_access`) and from any external billing provider such as Stripe.

---

## 2. Subscription Lifecycle States & Semantics

Defined by PostgreSQL enum `public.subscription_status`:

| Status      | Meaning                                                                                                 | Terminal | Timestamp Invariants                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `pending`   | Commercial record initialized before trial or paid term starts                                          | No       | `started_at` optional; `ended_at` `NULL`                                                       |
| `trialing`  | Evaluation window prior to paid billing term                                                            | No       | `started_at`, `trial_starts_at` required; `ended_at` `NULL`                                    |
| `active`    | Commercially active in good standing (stays `active` until period end if `cancel_at_period_end = true`) | No       | `started_at`, `current_period_starts_at`, `current_period_ends_at` required; `ended_at` `NULL` |
| `past_due`  | Payment or renewal overdue within a grace window; recoverable to `active`                               | No       | `started_at` required; `ended_at` `NULL`                                                       |
| `suspended` | Commercial subscription intentionally paused without terminating the record; recoverable to `active`    | No       | `started_at` required; `ended_at` `NULL`                                                       |
| `canceled`  | **Explicitly terminated** by customer request or operator (`canceled_at` + `ended_at` recorded)         | **Yes**  | `canceled_at` and `ended_at` required                                                          |
| `expired`   | **Naturally elapsed** (trial or term ended without conversion/renewal rather than explicit cancel)      | **Yes**  | `ended_at` required (`canceled_at` may stay `NULL`)                                            |

### Key State Distinctions

- **`past_due` vs. `suspended`**: `past_due` indicates a delinquent renewal still in recovery grace; `suspended` indicates an intentional commercial pause/hold. Both may recover to `active`.
- **`canceled` vs. `expired`**: `canceled` captures explicit termination intent (`canceled_at` always recorded); `expired` captures natural expiration of a trial or period without renewal. Both are terminal.
- **Cancellation request vs. actual cancellation (`cancel_requested_at` vs. `canceled_at`)**:
  - `schedule_cancel` (on `trialing`, `active`, or `past_due`) sets `cancel_at_period_end = true` and records `cancel_requested_at`, keeping `canceled_at = NULL`.
  - `revert_cancel` clears both `cancel_at_period_end = false` and `cancel_requested_at = NULL` while preserving `canceled_at = NULL`.
  - `finalize_cancel` transitions a scheduled period-end cancellation to `'canceled'`, preserves the original `cancel_requested_at`, and records the actual cancellation timestamp in `canceled_at` (and `ended_at`).
  - `cancel_immediately` records both `cancel_requested_at` (preserving an earlier scheduled request timestamp if present, otherwise `now()`) and the actual `canceled_at` + `ended_at` consistently.
  - Non-`canceled` statuses never hold a non-null `canceled_at`.

---

## 3. Allowed Lifecycle Transitions

Implemented identically in [`domain.ts`](../apps/console/src/lib/subscriptions/domain.ts), [`20261204100000_subscription_domain_foundation.sql`](../supabase/migrations/20261204100000_subscription_domain_foundation.sql), and [`20261204110000_subscription_domain_corrections.sql`](../supabase/migrations/20261204110000_subscription_domain_corrections.sql):

- `pending` -> `trialing`, `active`, `canceled`, `expired`
- `trialing` -> `active`, `past_due`, `suspended`, `canceled`, `expired`
- `active` -> `past_due`, `suspended`, `canceled`, `expired`
- `past_due` -> `active`, `suspended`, `canceled`, `expired`
- `suspended` -> `active`, `canceled`, `expired`
- `canceled` -> _(terminal — no transitions or mutations)_
- `expired` -> _(terminal — no transitions or mutations)_

PostgreSQL trigger `private.guard_organization_subscription_changes()` enforces the full 7×7 transition matrix and restricts same-status updates exclusively to `schedule_cancel` / `revert_cancel` toggles on `trialing`, `active`, and `past_due` rows (blocking arbitrary no-op or unrelated timestamp mutations). Database `CHECK` constraints enforce `ended_at >= started_at`, `trial_ends_at >= trial_starts_at`, `current_period_ends_at >= current_period_starts_at`, `cancel_requested_at >= started_at`, `canceled_at >= cancel_requested_at`, `ended_at >= cancel_requested_at`, `cancel_at_period_end` coherence, non-`canceled` rows having `canceled_at IS NULL`, and terminal `ended_at` coherence.

---

## 4. Organization Ownership & Multiplicity Policy

- Subscriptions belong to **`public.organizations`** (`organization_id`), never to individual `auth.users` profiles (`created_by` records the initiator strictly for audit lineage).
- Foreign keys use `ON DELETE RESTRICT` on both `organization_id` and `product_id` to prevent accidental deletion of commercial subscription history.
- **Multi-product**: An organization can hold simultaneous open subscriptions to different commercial products.
- **Historical retention**: Previous `canceled` or `expired` subscriptions remain permanently in `organization_subscriptions`; creating a subsequent subscription for the same product adds a new row.
- **Same-product concurrency guard**: Partial unique index `organization_subscriptions_one_open_per_org_product_idx` guarantees at most **one open** (`pending | trialing | active | past_due | suspended`) subscription per `(organization_id, product_id)` at any point in time.

---

## 5. Commercial Product Eligibility

Commercial subscription creation enforces distinct responsibilities between PostgreSQL and the static application registry without introducing dynamic module loading:

- **Database-enforced checks (`private.guard_organization_subscription_changes()`)**:
  - Verifies target `product_id` exists in `public.platform_products` and has `status = 'published'`.
  - Baseline safeguard explicitly rejects internal `'projects'` catalog rows (`product_row.module_id = 'projects'`).
  - Foreign keys enforce `ON DELETE RESTRICT` integrity against `platform_products`.
- **Application-enforced checks (`validateCommercialSubscriptionEligibility()` & `resolveCommercialSubscriptionEligibility()`)**:
  - Evaluates `public.platform_products` catalog status (`status === 'published'`) paired with static deployment manifest lookup (`getRegisteredProductModule()` in [`registry.ts`](../apps/console/src/lib/platform/registry.ts)):
    - Rejects missing/uninstalled modules (`module_not_installed`).
    - Rejects disabled modules (`module_disabled`).
    - Rejects all `distribution === 'internal'` modules such as `projects` (`internal_module_not_subscribable`).
    - Rejects unpublished (`draft` / `retired`) or missing catalog rows (`product_not_published` / `product_missing`).

---

## 6. Relationship to `organization_product_access`

`organization_subscriptions` and `organization_product_access` remain **strictly separate concepts**:

- **`organization_subscriptions`**: Commercial lifecycle agreement (trial dates, billing period dates, cancellation state).
- **`organization_product_access`**: Authoritative runtime product availability (`enabled | suspended | revoked`) checked by `resolveProductAccess()`.

Lifecycle changes in Milestone 04.1 **never automatically modify** `organization_product_access`. On `/organizations/[slug]/subscriptions`, runtime product access is displayed side-by-side with subscription state, highlighting any divergence explicitly. Future billing/entitlement milestones will introduce explicit synchronization workflows driven by verified billing events.

---

## 7. RLS, Authorization & Atomic Lifecycle Operations

- **Client privileges**: `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT SELECT TO authenticated;` on both `organization_subscriptions` and `organization_subscription_events`.
- **Organization reads**: Authenticated organization members (`private.is_organization_member(organization_id)`) may inspect their organization's subscriptions and events. [`server.ts`](../apps/console/src/lib/subscriptions/server.ts) exposes `getOrganizationSubscriptions()`, `getOrganizationSubscription()`, and `getSubscriptionEvents()` through the caller's authenticated RLS client.
- **Role helpers**: `canViewOrganizationSubscriptions(role)` (`owner | admin | member`) and `canManageOrganizationSubscriptions(role)` (`owner | admin`) define boundaries for future self-service billing actions.
- **Platform admin isolation**: Platform administrators do not receive blanket SQL `SELECT` access over customer subscription tables.
- **Atomic writes & actor verification**: `private.create_organization_subscription(...)` and `private.transition_organization_subscription(...)` (`SECURITY DEFINER`, `SET search_path = ''`, row-locked via `FOR UPDATE`, revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role` — never exposed as public RPCs) perform subscription creation/transition and append-only event insertion in a single transaction, delegating actor verification to `private.resolve_and_verify_subscription_actor(...)`:
  - **System-initiated operations (`actor_type = 'system'`)**: Require `auth.uid() IS NULL` and `p_actor_user_id IS NULL`, writing `created_by = NULL` and event `actor_user_id = NULL`. Authenticated human sessions cannot assert `'system'`.
  - **Human-initiated operations (`actor_type = 'organization_member' | 'platform_admin'`)**: Derive human identity strictly from an independently verified authenticated Supabase session (`auth.uid() IS NOT NULL` and `auth.role() = 'authenticated'`, e.g., future `SECURITY DEFINER` server-facing wrappers invoked with a verified user JWT). Any call with `auth.uid() IS NULL` (including raw `postgres` or `service_role` calls), missing/non-`'authenticated'` `auth.role()`, or mismatched `p_actor_user_id` raises SQLSTATE `42501`.
  - After identity derivation, `'organization_member'` verifies an `'owner'` or `'admin'` membership in `public.organization_memberships`, and `'platform_admin'` verifies an `'active'` record in `public.platform_administrators`.

### Supported ISO 4217 Currency Allowlist (`public.iso_4217_currencies`)

- Both `public.product_plan_prices.currency` and `public.organization_subscriptions.currency_snapshot` enforce foreign-key references to `public.iso_4217_currencies(code)` (`ON DELETE RESTRICT`), preventing unsupported codes (`ZZZ`, `XXX`, `XTS`, `XAU`, etc.) and unnormalized lowercase strings from entering prices or subscription snapshots.
- Input boundaries (`public.admin_create_product_plan_price`, `public.admin_update_draft_product_plan_price`, and Zod `currencyCodeSchema`) trim whitespace and normalize codes to uppercase before checking `is_active = true` / `isSupportedIso4217Currency`.
- **Authoritative Source & Edition**: Aligned strictly to **SIX Financial Information (ISO 4217 Maintenance Agency) Table A.1 (`list-one.xml`), edition `2026-09-17`** (`<ISO_4217 Pblshd="2026-09-17">`). Exponents use the formal ISO 4217 `<CcyMnrUnts>` definition rather than CLDR/locale cash rounding (so `AFN`, `ALL`, `IRR`, `KPW`, `LAK`, `LBP`, `MGA`, `MMK`, `RSD`, `SOS`, `SYP`, and `YER` all carry `minor_units = 2`).
- **Included vs. Excluded Codes**:
  - **Included (`153` active currencies)**: All circulating national and supranational legal-tender currencies from Table A.1 (`16` zero-decimal: `BIF, CLP, DJF, GNF, ISK, JPY, KMF, KRW, PYG, RWF, UGX, VND, VUV, XAF, XOF, XPF`; `130` two-decimal; `7` three-decimal: `BHD, IQD, JOD, KWD, LYD, OMR, TND`).
  - **Excluded**: Fund codes (`IsFund="true"`: `BOV, CHE, CHW, CLF, COU, MXV, USN, UYI, UYW, XAD`), precious metals (`XAG, XAU, XPD, XPT`), bond/IMF/regional accounting units (`XBA`..`XBD`, `XDR, XSU, XUA`), testing/no-currency codes (`XTS, XXX`), non-circulating/duplicate parallel codes (`SVC, VED`), and retired Table A.3 currencies (`ANG` superseded by `XCG` via Amendment 176, `BGN` superseded by `EUR` via Amendment 180, plus `HRK, CUC, SLL, ZWL`). Superseded rows `ANG` and `BGN` remain in `public.iso_4217_currencies` with `is_active = false` so historical foreign keys stay intact while new prices in retired codes are blocked.
- **How to Update & Verify Parity**: Add newly adopted currencies or update/deactivate superseded currencies via a forward-only SQL migration modifying `public.iso_4217_currencies` alongside a synchronized update to `SUPPORTED_ISO_4217_CURRENCY_MINOR_UNITS` in [`plans.ts`](../apps/console/src/lib/subscriptions/plans.ts). Automated DB integration tests in [`product-plans-pricing.db.test.ts`](../apps/console/tests/db/product-plans-pricing.db.test.ts) compare every active database row (`code`, `minor_units`, `is_active`) 1:1 against the TypeScript registry on every `test:db` run.

### Subscription Creation Default Status

- Both `createOrganizationSubscriptionWithPlanInputSchema` ([`schemas.ts`](../apps/console/src/lib/subscriptions/schemas.ts)) and `public.create_organization_subscription(...)` default omitted `initialStatus` / `p_initial_status` to `'pending'`, preserving explicit opt-in status selection only where already authorized and never auto-activating entitlements.

---

## 8. Append-Only Subscription Event History

`public.organization_subscription_events` records every lifecycle creation and transition (`subscription.created`, `subscription.trial_started`, `subscription.activated`, `subscription.past_due`, `subscription.suspended`, `subscription.resumed`, `subscription.cancel_scheduled`, `subscription.cancel_reverted`, `subscription.canceled`, `subscription.expired`):

- `BEFORE INSERT` trigger (`private.verify_subscription_event_parent()`) verifies parent `organization_id` alignment and actor attribution consistency (`'system'` -> `actor_user_id IS NULL`; human actor types -> non-null `actor_user_id`).
- `BEFORE UPDATE OR DELETE` trigger (`block_subscription_event_mutation`) raises SQLSTATE `42501`, guaranteeing append-only immutability.
- Event metadata is enforced at **both** the application boundary ([`subscriptionMetadataSchema`](../apps/console/src/lib/subscriptions/schemas.ts) / [`sanitizeAuditMetadata()`](../apps/console/src/lib/platform/admin-permissions.ts)) and the PostgreSQL boundary (`org_sub_event_metadata_valid` `CHECK` constraint + `private.is_valid_subscription_event_metadata(jsonb)`), normalizing punctuation variants (hyphens, dots, spaces, underscores such as `api-key`, `access-token`, `service-role`, `private.key`, `user-email`), requiring JSON objects `<= 4096` bytes, `<= 16` trimmed keys (`1..48` chars), and scalar-only values (`string <= 160`, `number`, `boolean`, `null`).

---

## 9. Decisions Deferred to Milestone 04.2+

- Pricing plans, currencies, billing intervals, seat counts, and plan catalog tables.
- Customer checkout flows, payment method collection, invoices, dunning/retry schedules, refunds, and tax calculation.
- Usage metering and plan-level feature entitlements.
- Controlled subscription-to-`organization_product_access` synchronization rules.

---

## 10. Future Provider Integration Boundaries

External billing providers (such as Stripe) will integrate cleanly in later milestones by:

- Introducing provider mapping tables (storing external customer/subscription identifiers and idempotent webhook event logs) referencing `organization_subscriptions.id` rather than embedding provider columns into core domain tables.
- Translating verified provider webhook events through domain validators (`transition_organization_subscription`) and atomic transaction locks without bypassing timestamp or transition invariants.
