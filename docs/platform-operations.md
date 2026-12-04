# Platform Operations & Readiness Guide

[← Back to Documentation Catalogue](README.md)

This guide covers day-to-day operational readiness for SaaS Engine (**Milestone 03.5**): health diagnostics, product registry/catalog verification, bounded audit inspection, administrator bootstrap and recovery, deployment checks, and incident playbooks.

> **Scope Note:** Milestone 03.5 deliberately excludes billing plans, subscriptions, invoices, usage metering, customer workspace browsing by operators, and dynamic plugin loading.

---

## 1. Platform Health Checks

SaaS Engine separates unauthenticated container probes from authenticated internal operator diagnostics:

| Surface                      | Audience                        | What It Verifies                                                                                                                | Credentials / Secrets Returned  |
| ---------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `GET /api/health`            | Load balancers / Orchestrator   | Process **liveness** (`{ status: "ok", service: "saas-engine-console" }`)                                                       | None                            |
| `GET /api/health/ready`      | Orchestrators / CI readiness    | Environment config, Supabase Auth `/auth/v1/health`, PostgreSQL `SELECT 1` (`200` on `ready`/`degraded`, `503` on error)        | None (booleans/enums only)      |
| `/status`                    | Signed-out or local dev         | High-level infrastructure readiness (redacts latency and host details when `NODE_ENV=production`)                               | None                            |
| `/platform-admin` (Overview) | Active `super_admin`/`operator` | Live 8-card **Operational Health Dashboard** (liveness, readiness, DB, Auth API, env config, registry, catalog, recent denials) | None (sanitized summaries only) |

All dependency probes apply bounded timeouts (`2500ms`) via [`getInternalDiagnostics()`](../apps/console/src/lib/supabase/health.ts) and isolate failures so an optional or unreachable signal never crashes the `/platform-admin` console. Diagnostic reads never use `SUPABASE_SERVICE_ROLE_KEY`.

---

## 2. Understanding Health States

Each indicator card on `/platform-admin` reports one of four explicit states computed by [`buildOperationalHealthSummary()`](../apps/console/src/lib/platform/operations.ts):

- **Healthy**: Probe or consistency check passed cleanly.
- **Degraded**: The console process can serve traffic, but an optional or unconfigured subsystem (`not_configured`), catalog warning (`commercial_missing_catalog` / zero enabled tenants), or recent denied authorization attempt needs attention.
- **Unavailable**: A critical readiness, configuration validation (`PLATFORM_ADMIN_EMAIL_ALLOWLIST` or server/public Zod failure), database authentication, or module registry invariant failed.
- **Not checked**: A check was skipped because its upstream prerequisite (for example Supabase client session or database probe) did not complete.

Remember the distinction between **liveness** and **readiness**:

- Process **liveness** stays `Healthy` whenever Next.js App Router can respond to HTTP requests, even if PostgreSQL or Supabase Auth is degraded or unreachable.
- Application **readiness** drops to `Degraded` or `Unavailable` (HTTP `503` on `/api/health/ready`) when configuration or backing services fail.

---

## 3. Diagnosing Product Registry & Catalog Inconsistencies

Open **`/platform-admin/diagnostics`** ([diagnostics/page.tsx](../apps/console/src/app/platform-admin/diagnostics/page.tsx)) to inspect how statically compiled deployment modules align with `public.platform_products` and aggregate organization product access counts (`Enabled / Suspended / Revoked`).

No tenant IDs, names, or customer business records are ever queried or displayed on this page—only aggregate status counts returned by `public.admin_get_product_access_summary()`.

### Diagnostic Conditions & Recovery Guidance

| Condition Code                          | Meaning                                                         | Remediation Path           |
| --------------------------------------- | --------------------------------------------------------------- | -------------------------- |
| `missing_installed_module`              | Catalog row references a `module_id` missing from code registry | Deploy module or retire    |
| `module_disabled`                       | Compiled manifest has `status: "disabled"`                      | Deployment change / retire |
| `commercial_missing_catalog`            | Installed commercial module has no `platform_products` entry    | Admin UI (Catalog)         |
| `internal_module_in_catalog`            | An `internal` module (such as `projects`) has a catalog row     | Admin UI (Retire) / SQL    |
| `duplicate_or_conflicting_mapping`      | Multiple manifests or catalog entries share the same `moduleId` | Deployment / SQL cleanup   |
| `invalid_product_metadata`              | Blank or malformed product name/metadata on a catalog entry     | Admin UI (Catalog)         |
| `retired_product_with_active_access`    | Retired product still has `enabled` or `suspended` tenant rows  | Admin UI (Tenant Access)   |
| `published_not_operationally_available` | Published product fails deployment consistency checks           | Deployment / Retire        |
| `published_no_enabled_organizations`    | Published commercial product has `0` enabled organizations      | Admin UI (Tenant Access)   |

Diagnostics never auto-mutate product availability; operators follow the displayed recovery guidance explicitly.

---

## 4. Reviewing Audit Events

Open **`/platform-admin/audit`** ([audit/page.tsx](../apps/console/src/app/platform-admin/audit/page.tsx)) to inspect `public.platform_admin_audit_events`.

- **Access control**: Active `super_admin` and `operator` accounts only (RLS enforced); historical rows are immutable via `BEFORE UPDATE OR DELETE` trigger (`42501`).
- **Bounded querying**: Strict Zod parameter validation ([`parseAuditFilterParams()`](../apps/console/src/lib/platform/operations.ts)) limits page size (`<= 50`), filters by actor (`admin_list_audit_actors()`), exact action, exact target type, target ID substring, UTC date range (`from`/`to`), and sanitized search (`q`), rejecting malformed filter characters or inverted date ranges.
- **Event details & redaction**: Clicking **View details** opens a detail pane showing the actor's email/display name, event UUID, target, and metadata passed through [`sanitizeAuditMetadata()`](../apps/console/src/lib/platform/admin-permissions.ts), which redacts tokens, passwords, API keys, service-role secrets, allowlists, session cookies, and PII fields on read as well as blocking them at write validation.

---

## 5. Bootstrapping the First Administrator

See [Platform Administration & Product Operations](platform-administration.md) for detailed mechanics:

1. Configure `PLATFORM_ADMIN_EMAIL_ALLOWLIST` (server-only, comma-separated) and `DATABASE_URL`.
2. Sign up and confirm the operator account's email in Supabase Auth (`email_confirmed_at IS NOT NULL`).
3. Activate via web `/platform-admin/bootstrap` or CLI:
   ```bash
   pnpm platform:bootstrap-admin -- --email operator@company.com
   ```
4. Once `super_admin` is active in `public.platform_administrators`, grant other operators via `/platform-admin/administrators` and clear unnecessary emails from `PLATFORM_ADMIN_EMAIL_ALLOWLIST`.

---

## 6. Administrator Recovery & Credential Rotation

- **Accidental revocation of a `super_admin` or `operator`** (when at least one active `super_admin` remains): An active `super_admin` opens `/platform-admin/administrators` and clicks **Reactivate**. Revoked accounts can never self-reactivate through allowlist bootstrap.
- **Last active `super_admin` lockout** (identity provider/email lost): Because PostgreSQL triggers block revoking/demoting the last active `super_admin`, create and verify a replacement user in Supabase Auth, grant via `pnpm platform:bootstrap-admin -- --email recovery@company.com` (or SQL `SELECT * FROM private.bootstrap_platform_administrator('<replacement-uuid>')`), and then revoke the old account in `/platform-admin/administrators`.
- **Credential rotation**:
  - Rotate `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the runtime secret store cleanly without baking secrets into Docker images, then verify `/platform-admin` health cards return `Healthy`.
  - Rotate `PLATFORM_ADMIN_EMAIL_ALLOWLIST` anytime without disrupting active database-backed administrators.

---

## 7. Database Migration & Deployment Verification

Before releasing to production:

```bash
pnpm exec supabase config validate
pnpm supabase:reset          # Verifies clean migrations from empty DB
pnpm supabase:types          # Verifies database.types.ts matches schema
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:db                 # Real PostgreSQL/Supabase RLS + RPC tests
pnpm build
```

Production configuration checks ([environment.md](environment.md)):

- Set `NODE_ENV=production` and `STRICT_ENV_VALIDATION=true` (enforces `NEXT_PUBLIC_APP_URL`, Supabase keys, `DATABASE_URL`).
- Never set `ENABLE_COMMERCIAL_TEST_FIXTURE=1` in production: [`parseServerEnv()`](../apps/console/src/lib/env.server.ts) rejects it when `NODE_ENV=production` and [`registry.ts`](../apps/console/src/lib/platform/registry.ts) disables test fixtures in production/strict mode.

---

## 8. Common Operational Failure Scenarios

| Symptom                                            | Likely Cause                                                                               | Resolution                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `/api/health/ready` returns `503`                  | Unreachable PostgreSQL, invalid `DATABASE_URL`, or Auth API down                           | Check `/platform-admin` health cards and container logs for error category        |
| Environment Configuration card shows `Unavailable` | Missing required strict env var or invalid `PLATFORM_ADMIN_EMAIL_ALLOWLIST`                | Fix env value (no raw values echoed in errors) and restart server                 |
| Bootstrap fails even though user signed up         | Email unverified (`email_confirmed_at IS NULL`), not in allowlist, or previously `revoked` | Verify email / allowlist match; if `revoked`, reactivate via active `super_admin` |
| Published product denied on `/commercial-*` route  | Module missing/disabled in deployment or tenant org lacks `enabled` access                 | Inspect `/platform-admin/diagnostics` and `/platform-admin/organizations`         |
| High `Recent Operational Errors` count             | Repeated denied admin/bootstrap attempts or unauthorized RPC calls                         | Filter `/platform-admin/audit` by `.denied` actions and review actors             |
