# ADR 0007: Static Product Module Registry & Multi-Product Composition

- **Status:** Accepted
- **Date:** 2026-12-02
- **Milestone:** 03.2 — Product Module Registry & Composition Architecture

---

## Context

SaaS Engine hosts multiple SaaS products inside a single Next.js + Supabase PostgreSQL deployment sharing one identity, organization, and active-workspace foundation. Without an explicit module contract:

1. Product entries (`Projects`) get hardcoded directly in shared navigation (`ConsoleShell`) and auth proxy allowlists (`PROTECTED_ROUTE_PREFIXES`).
2. Product domains risk importing internal auth/organization implementation details or cross-importing another product's internal helpers.
3. Static deployment installation could be conflated with customer subscriptions, entitlements, or platform operator privileges.

---

## Decision

1. **Static Code-Level Registry (`createProductRegistry` / `PRODUCT_MODULE_REGISTRY`)**:
   - Modules declare typed, serializable `ProductModuleManifest` metadata (`id`, `name`, `description`, `version`, `baseRoute`, `icon`, `status`, `requiredCapabilities`, `navigation`).
   - All installed modules are statically imported into `apps/console/src/lib/platform/registry.ts` and validated with Zod for unique IDs, unique navigation IDs, valid app-relative routes, and zero collisions against reserved platform routes or peer modules.
   - Dynamic filesystem scanning, runtime third-party plugins, and executable manifests in PostgreSQL are explicitly rejected.

2. **Stable Shared Platform Contracts & Boundary Enforcement**:
   - Introduced `apps/console/src/lib/platform/contracts.ts` and `contracts.server.ts` as the single shared facade consumed by product modules (`Projects`).
   - Enforced one-way dependency rules in `apps/console/eslint.config.mjs` (`no-restricted-imports`) and automated tests so platform core and peer product modules cannot import product internals.

3. **Explicit Integration Boundaries for Future Billing & Platform Admin**:
   - Defined `resolveProductAccess` as the composition point separating deployment installation from catalog listing, organization subscription, feature entitlements, and RLS authorization (without creating billing/catalog DB tables yet).
   - Defined `PlatformAdminContext` (`getPlatformAdminContext`) strictly independent of customer `OrganizationRole`.

---

## Consequences

- `ConsoleShell` renders grouped `Platform` and `Products` sections automatically from registered module manifests, with `Projects` as the working reference module preserving `/projects` routes and PostgreSQL RLS invariants.
- Adding a new SaaS product requires only registering its static manifest once while preserving compile-time tree shaking, strict TypeScript checking, and ESLint isolation boundaries.
