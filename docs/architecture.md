# Architecture — SaaS Engine

[← Back to Documentation Catalogue](README.md)

## 1. Current State vs. Roadmap

This document distinguishes between **what exists today (Milestones 01.1, 02.1–02.4, 03.1–03.5 & 04.1)** and **planned future capabilities**.

### Implemented in Milestones 01, 01.1, 02.1–02.4, 03.1–03.5 & 04.1 (Current)

- **Monorepo Orchestration**: Nx (`24.x`) with `pnpm` workspaces (`apps/*`, `packages/*`).
- **Shared Configuration Package**: `packages/shared-config` (`@saas-engine/shared-config`) centralizing strict TypeScript, ESLint flat config + Nx module boundaries, and Prettier conventions.
- **Platform Console**: `apps/console` (`@saas-engine/console`), a Next.js App Router application providing:
  - Separated public (`apps/console/src/lib/env.ts`) and `server-only` (`apps/console/src/lib/env.server.ts`) Zod environment validation — see [Environment & Configuration](environment.md).
  - Separated liveness (`GET /api/health`), readiness (`GET /api/health/ready`), and server-only internal diagnostics (`apps/console/src/lib/supabase/health.ts`) — see [Health, Readiness & Diagnostics](health-monitoring.md).
  - Email/password authentication, email confirmation callback (`/auth/callback`), password recovery, Next.js 16 `proxy.ts` session refresh, protected platform routes (`/dashboard`, `/profile`, `/organizations`, `/products`, `/platform-admin`) plus registered product base routes, and RLS-enforced profile editing — see [Authentication, Session Refresh & Profiles](authentication.md).
  - Organization creation (`/organizations/new`), listing (`/organizations`), details/settings (`/organizations/[slug]`), member role management & invitations (`/organizations/[slug]/members`), invitation acceptance (`/invitations/accept`), Mailpit/SMTP email delivery, and persistent per-user active organization selection & sidebar switcher (`getActiveOrganizationContext`, `selectActiveOrganizationAction`, `OrganizationSwitcher`) — see [Organizations, Memberships & Invitations](organizations.md).
  - Static product module registry (`PRODUCT_MODULE_REGISTRY`), `ProductModuleManifest` (`internal` vs. `commercial` classification), shared platform contracts (`apps/console/src/lib/platform/`), ESLint cross-module isolation rules, and access-filtered `Platform` vs. `Products` console navigation — see [Product Module Registry & Composition](product-modules.md).
  - Customer-facing product catalog (`/products`), registry/catalog consistency checks, fail-closed `resolveProductAccess()`, and shared commercial route guard (`requireCommercialProductRoute`) — see [Product Catalog & Organization Product Access](product-catalog-and-access.md).
  - Internal platform administration console (`/platform-admin`, `/platform-admin/diagnostics`, `/platform-admin/audit`, separated from customer tenant roles and backed by `public.platform_administrators`, `public.platform_admin_audit_events`, controlled allowlist bootstrap, `super_admin` vs. `operator` separation, live operational health monitoring, bounded audit querying, registry/catalog diagnostics, and narrow scoped `SECURITY DEFINER` RPCs) — see [Platform Administration](platform-administration.md) and [Platform Operations & Readiness](platform-operations.md).
  - Organization-owned, provider-independent commercial subscription domain (`public.organization_subscriptions`, append-only `public.organization_subscription_events`, pure lifecycle/timestamp validation, read-only `/organizations/[slug]/subscriptions` overview explicitly separated from `organization_product_access`) — see [Subscription Domain Model](subscription-domain.md).
  - Internal reference registered product module: `Projects` (`/projects`, `/projects/new`, `/projects/[slug]`) featuring active-organization listing & filters, per-organization unique slugs, metadata editing, and owner/admin archive/restore lifecycle controls — see [Projects & Organization-Scoped Resources](projects.md).
  - Responsive Overview (`/`) and Platform Status (`/status`) interfaces.
- **Database Infrastructure & Identity/Tenancy Foundation (Milestones 02.1, 02.3, 02.4, 03.1, 03.3–03.5 & 04.1)**:
  - Local Supabase CLI setup (`supabase/config.toml`, `supabase/seed.sql`, `supabase/migrations/`, and atomic `scripts/gen-supabase-types.mjs`).
  - Core multi-tenancy PostgreSQL schema (`public.profiles` including `active_organization_id`, `public.organizations`, `public.organization_memberships`, `public.organization_invitations`, `public.projects`, `public.platform_products`, `public.organization_product_access`, `public.platform_administrators`, `public.platform_admin_audit_events`, `public.organization_subscriptions`, `public.organization_subscription_events`, and explicit PostgreSQL enums), non-exposed `private` helper schema, triggers, atomic `create_organization()`, invitation, and scoped `admin_*` RPCs, scoped `get_organization_members()` projection, and Row-Level Security (RLS) policies — see [Database Schema, Multi-Tenancy & RLS](database.md).
- **Verification & Delivery**: Vitest unit tests, real PostgreSQL/Supabase Auth & RLS integration tests (`pnpm test:db`), Playwright E2E tests, multi-stage non-root `Dockerfile`, and GitHub Actions CI (`quality`, `e2e`, `db-security`).
- **Decisions**: Recorded in [ADR 0001](decisions/0001-foundation-stack.md), [ADR 0002](decisions/0002-environment-and-health-hardening.md), [ADR 0003](decisions/0003-identity-tenancy-database-foundation.md), [ADR 0004](decisions/0004-organization-invitations-and-scoped-profiles.md), [ADR 0005](decisions/0005-active-organization-preference.md), [ADR 0006](decisions/0006-organization-scoped-resource-pattern.md), [ADR 0007](decisions/0007-product-module-registry-and-composition.md), [ADR 0008](decisions/0008-product-catalog-and-organization-access.md), [ADR 0009](decisions/0009-platform-administration-and-audit-trail.md), [ADR 0010](decisions/0010-platform-operational-readiness.md), and [ADR 0011](decisions/0011-subscription-domain-model.md).

### Planned Roadmap (Not Yet Implemented)

The following capabilities are **explicitly out of scope for Milestones 01–04.1** and will be added incrementally in subsequent milestones:

- OAuth providers, SSO, and multi-factor authentication (MFA).
- Dynamic module/plugin loading or marketplace installation.
- Payment provider adapters (e.g., Stripe checkout/webhooks), pricing plans, invoices, feature entitlements, and usage metering.
- Customer organization audit feeds, notifications, developer SDK, and CLI tooling.
- Additional independently deployable applications (`docs`, example products, developer tools).

---

## 2. Modular Monolith Approach

SaaS Engine adopts a **modular monolith** architecture:

- **Single Repository, Explicit Boundaries**: All shared core infrastructure, modules, and product applications live in one Nx workspace so refactoring, type checking, and contract enforcement remain atomic.
- **No Premature Microservices**: `apps/console` uses Next.js Server Components and Route Handlers directly for server-side operations. A dedicated backend service will only be introduced when the developer SDK or background workload isolation demands it.
- **Product-Agnostic Core**: Core packages must remain independent of any specific SaaS product domain.

---

## 3. Nx Workspace & Dependency Boundaries

Project dependency rules are enforced by `@nx/enforce-module-boundaries` in `packages/shared-config/eslint/base.mjs` using project tags in each `project.json`:

| Project / Layer                                      | Tags                          | Allowed Dependencies                         |
| ---------------------------------------------------- | ----------------------------- | -------------------------------------------- |
| Applications (`apps/*`)                              | `scope:app`, `type:nextjs`    | `scope:shared`, `scope:core`, `scope:module` |
| Business Modules (future `packages/*`)               | `scope:module`                | `scope:shared`, `scope:core`                 |
| Core Infrastructure (future `packages/*`)            | `scope:core`                  | `scope:shared`, `scope:core`                 |
| Shared Utilities & Config (`packages/shared-config`) | `scope:shared`, `type:config` | `scope:shared` (or `type:config` only)       |

### Boundary Invariants

1. **No upward dependencies**: Shared packages and core infrastructure must never depend on applications.
2. **No cross-product leakage**: Product-specific logic lives in product apps or isolated product modules, never inside core infrastructure.
3. **No circular dependencies**: Disallowed across all workspace projects.
4. **Public exports only**: Packages must expose explicit entry points via `package.json` `"exports"`. Deep imports into another package's internal files are prohibited.

---

## 4. Supabase Infrastructure Responsibility

Supabase provides the backing platform infrastructure:

- **PostgreSQL**: Source of truth for relational data, constraints, migrations, and Row-Level Security policies.
- **Supabase Auth**: Identity provider (`auth` schema managed exclusively by Supabase).
- **Supabase Storage**: Object storage (`storage` schema managed exclusively by Supabase).

Application code communicates with Supabase through `@supabase/ssr` and `@supabase/supabase-js` using only the publishable/anon key for request-scoped operations. The `SUPABASE_SERVICE_ROLE_KEY` is strictly server-only and reserved for future trusted administrative/background workflows.

For database readiness (`SELECT 1`), `apps/console` uses the lightweight zero-dependency `postgres` driver (`postgres@4.x`) strictly inside server-only health checks rather than introducing a full ORM or exposing raw TCP reachability as query readiness.

---

## 5. Future Extensibility Architecture

- **Multi-Tenancy**: Future organization and membership tables will enforce tenant isolation directly in PostgreSQL via RLS policies derived from authenticated session claims, paired with server-side context resolution.
- **Module & Plugin System**: Future reusable domain modules (billing, entitlements, audit log, notifications) will live under `packages/` with `scope:module` tags and well-defined TypeScript contracts.
- **Independent Product Deployments**: New SaaS products will be added under `apps/<product-name>` (`scope:app`), composing shared core and module packages while deploying independently via dedicated container targets.
