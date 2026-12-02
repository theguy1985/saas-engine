# Architecture — SaaS Engine

[← Back to Documentation Catalogue](README.md)

## 1. Current State vs. Roadmap

This document distinguishes between **what exists today (Milestone 01 / 01.1)** and **planned future capabilities**.

### Implemented in Milestone 01 & 01.1 (Current)

- **Monorepo Orchestration**: Nx (`24.x`) with `pnpm` workspaces (`apps/*`, `packages/*`).
- **Shared Configuration Package**: `packages/shared-config` (`@saas-engine/shared-config`) centralizing strict TypeScript, ESLint flat config + Nx module boundaries, and Prettier conventions.
- **Platform Console**: `apps/console` (`@saas-engine/console`), a Next.js App Router application providing:
  - Separated public (`apps/console/src/lib/env.ts`) and `server-only` (`apps/console/src/lib/env.server.ts`) Zod environment validation — see [Environment & Configuration](environment.md).
  - Separated liveness (`GET /api/health`), readiness (`GET /api/health/ready`), and server-only internal diagnostics (`apps/console/src/lib/supabase/health.ts`) — see [Health, Readiness & Diagnostics](health-monitoring.md).
  - Responsive Overview (`/`) and Platform Status (`/status`) interfaces.
- **Database Infrastructure**: Local Supabase CLI setup (`supabase/config.toml`, `supabase/seed.sql`, `supabase/migrations/`, and atomic `scripts/gen-supabase-types.mjs`).
- **Verification & Delivery**: Vitest unit tests, Playwright E2E tests, multi-stage non-root `Dockerfile`, and GitHub Actions CI.
- **Decisions**: Recorded in [ADR 0001](decisions/0001-foundation-stack.md) and [ADR 0002](decisions/0002-environment-and-health-hardening.md).

### Planned Roadmap (Not Yet Implemented)

The following capabilities are **explicitly out of scope for Milestone 01** and will be added incrementally in subsequent milestones:

- Central authentication and identity flows (Supabase Auth integration).
- Organization-based multi-tenancy with PostgreSQL Row-Level Security (RLS).
- Membership management, RBAC, and granular permissions.
- Product registry and module/plugin lifecycle management.
- Subscription management, feature entitlements, and usage metering.
- Audit logging, notifications, developer SDK, and CLI tooling.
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
