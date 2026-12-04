# ADR 0010: Platform Operational Readiness, Read-Only Operational RPCs & Production Fixture Isolation

- **Status:** Accepted
- **Date:** 2026-12-04
- **Milestone:** 03.5 — Platform Operational Readiness

---

## Context

Milestone 03.4 introduced database-backed platform administration (`/platform-admin`), but operators still lacked an internal operational health view, bounded/filterable audit log inspection, product registry/catalog diagnostics with tenant-safe access counts, and explicit code-level prevention of development test fixtures in production builds.

---

## Decision

1. **Reuse Existing Liveness/Readiness Boundary Without Adding Heavy Observability Dependencies**:
   - `/platform-admin` aggregates `getLivenessStatus()` and `getInternalDiagnostics()` (bounded `2500ms` timeout probes) alongside `PLATFORM_ADMIN_EMAIL_ALLOWLIST` validity, compiled module registry health, catalog consistency, and recent denied audit event counts.
   - Liveness remains explicitly separated from dependency readiness so optional/degraded checks never crash the administrative console or expose connection strings/stack traces.

2. **Two Narrow Read-Only `SECURITY DEFINER` RPCs for Operational Visibility**:
   - `public.admin_get_product_access_summary()` aggregates integer `enabled`, `suspended`, and `revoked` counts strictly grouped by `product_id` (exposing zero organization IDs, names, or customer business data).
   - `public.admin_list_audit_actors()` resolves `user_id`, `email`, and `display_name` solely for actors referenced in `platform_administrators` or `platform_admin_audit_events` so `operator` accounts can filter and read actor attribution in `/platform-admin/audit` without gaining `super_admin` admin-management access.
   - Composite indexes on `(actor_user_id, created_at DESC, id DESC)` and `(action, created_at DESC, id DESC)` support bounded pagination (`<= 50` rows/page) alongside strict Zod filter validation and dual write/read metadata redaction.

3. **Explicit Prevention of Development Test Fixtures in Production**:
   - `parseServerEnv()` rejects `ENABLE_COMMERCIAL_TEST_FIXTURE=1` when `NODE_ENV=production`, and `getDeploymentModuleRegistry()` never loads `commercial-fixture` when `NODE_ENV=production` or `STRICT_ENV_VALIDATION=true`.

---

## Consequences

- Operators gain actionable readiness, diagnostics, and forensic audit visibility while preserving strict tenant isolation, append-only audit immutability, and zero `SUPABASE_SERVICE_ROLE_KEY` usage in read paths.
- Local E2E runs testing the commercial fixture execute cleanly under `next dev` (`NODE_ENV=development`), matching Playwright and CI configuration, while production Docker runtimes cannot activate test fixtures.
