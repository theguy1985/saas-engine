# ADR 0011: Provider-Independent Organization Subscription Domain Model

- **Status:** Accepted
- **Date:** 2026-12-04
- **Milestone:** 04.1 — Subscription Domain Model

---

## Context

To prepare the modular monolith for future billing and commercial entitlements without coupling early domain logic to Stripe or premature pricing/invoice workflows, SaaS Engine needed an explicit PostgreSQL and TypeScript domain model capturing organization-owned product subscriptions and immutable lifecycle history while preserving the existing `organization_product_access` authorization boundary.

---

## Decision

1. **Seven-State Provider-Independent Lifecycle (`subscription_status`)**:
   - Adopted `pending`, `trialing`, `active`, `past_due`, `suspended`, `canceled`, and `expired` with explicit PostgreSQL `CHECK` constraints for trial bounds, period bounds, `cancel_at_period_end` / `cancel_requested_at` vs. actual `canceled_at`, and terminal `ended_at` coherence, paired with a `BEFORE UPDATE` trigger enforcing the full transition matrix and permitting same-status updates strictly for explicit cancellation scheduling or reverting.

2. **Strict Separation from `organization_product_access`**:
   - Subscription rows describe the commercial relationship only; `resolveProductAccess()` continues relying exclusively on `public.organization_product_access`. Lifecycle transitions do not mutate runtime product access automatically.

3. **Partial Unique Index for Same-Product Multiplicity + History Retention**:
   - Organizations may hold subscriptions to multiple different commercial products and retain unlimited historical `canceled`/`expired` rows for any product, while partial unique index `organization_subscriptions_one_open_per_org_product_idx` prevents concurrent open duplicates per `(organization_id, product_id)`.
   - Foreign keys use `ON DELETE RESTRICT` on `organization_id` and `product_id` so commercial history cannot be deleted accidentally.

4. **Read-Only RLS & Privileged-Contract Lifecycle Routines**:
   - Client grants on `organization_subscriptions` and `organization_subscription_events` remain `SELECT`-only for authenticated organization members (`is_organization_member`). Lifecycle mutations occur atomically in `private.create_organization_subscription` and `private.transition_organization_subscription` (revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`). Human actor attribution derives strictly from authenticated session identity (`auth.uid()` + `auth.role() = 'authenticated'`), rejecting forged caller IDs when `auth.uid() IS NULL`, while `'system'` operations require `auth.uid() IS NULL` and `actor_user_id IS NULL`. Event metadata enforces punctuation-normalized secret/PII key rejection (`private.is_valid_subscription_event_metadata`) and writes immutable `organization_subscription_events` rows in the same transaction.
   - Commercial product eligibility separates database-enforced `'published'` catalog guarantees from application-enforced static registry validation (`resolveCommercialSubscriptionEligibility` + `validateCommercialSubscriptionEligibility`).

---

## Consequences

- Future billing milestones (04.2+) can introduce pricing plans, checkout, and external provider adapter mappings cleanly on top of `organization_subscriptions.id` without refactoring core tenant isolation, `organization_product_access`, or historical records.
- Deleting an organization that holds commercial subscription records is safely blocked by `ON DELETE RESTRICT` unless handled explicitly through an approved commercial retention/archival workflow.
