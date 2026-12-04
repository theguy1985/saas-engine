# ADR 0009: Database-Backed Platform Administration, Controlled Bootstrap & Append-Only Audit Trail

- **Status:** Accepted
- **Date:** 2026-12-03
- **Milestone:** 03.4 — Platform Administration & Product Operations

---

## Context

With `public.platform_products` and `public.organization_product_access` locked down to read-only client access in Milestone 03.3, internal operators needed a secure console (`/platform-admin`) to publish/retire catalog products, enable/suspend/revoke customer organization product access, manage operator roles, and inspect audit history—without blurring tenant organization roles, relying on custom JWT claims, or exposing generic `SUPABASE_SERVICE_ROLE_KEY` client bypasses across server actions.

---

## Decision

1. **Controlled Bootstrap Allowlist (`PLATFORM_ADMIN_EMAIL_ALLOWLIST`) Strictly for Initial Activation**:
   - Server-only env validation normalizes and deduplicates the comma-separated allowlist cleanly, tolerating an unset/empty list without errors and rejecting invalid emails without echoing secrets.
   - Web (`/platform-admin/bootstrap`) and CLI (`pnpm platform:bootstrap-admin`) bootstrap invoke `private.bootstrap_platform_administrator(uuid)` over direct `DATABASE_URL`, enforcing verified email (`email_confirmed_at IS NOT NULL`), idempotency when `'active'`, and rejection of `'revoked'` records.
   - Ongoing platform administration checks database rows in `public.platform_administrators` exclusively; adding an email to the allowlist never grants direct runtime access without database provisioning.

2. **Database-Backed Two-Tier Role Model & Complete Tenant Separation**:
   - `public.platform_administrators` defines `'super_admin'` and `'operator'` roles with `'active' | 'revoked'` status, `BEFORE UPDATE` protection preventing modification of `user_id` or demoting/revoking the last active `'super_admin'`, and `SELECT`-only client access (`self` or active `super_admin`).
   - Customer organization `owner`/`admin`/`member` roles have zero access to `/platform-admin`, `admin_*` RPCs, or `platform_admin_audit_events`.

3. **Narrow Scoped `SECURITY DEFINER` RPC Boundary**:
   - Rather than passing `SUPABASE_SERVICE_ROLE_KEY` into application mutations, all catalog, tenant-access, and admin lifecycle operations invoke focused `public.admin_*` PostgreSQL `SECURITY DEFINER` RPCs with pinned `SET search_path = ''`, explicit role checks (`private.is_active_platform_admin(...)`), revoked `anon` access, minimal tenant summary projections (`id`, `name`, `slug`, `created_at` only), and atomic audit insertion inside the same transaction.

4. **Append-Only Audit Trail (`public.platform_admin_audit_events`)**:
   - Enforced via `BEFORE UPDATE OR DELETE` trigger (`platform_admin_audit_events_immutable` returning `42501`), bounded metadata checks (`<= 4096` bytes), disallowed secret key validation in app Zod schemas, and out-of-band denied-attempt recording via `private.record_platform_audit_event(...)`.

---

## Consequences

- Operators cannot accidentally view customer projects, workspace data, or member rosters from the platform admin console unless they separately belong to that customer organization.
- Revoking a platform administrator immediately blocks all `/platform-admin` routes and RPCs on the next request without waiting for JWT expiry or session invalidation, while preserving audit history and recovery paths.
