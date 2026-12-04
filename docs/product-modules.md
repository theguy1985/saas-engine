# Product Module Registry & Composition Architecture

[← Back to Documentation Catalogue](README.md)

This guide documents **Milestones 03.2 & 03.3** — the code-level module manifest, internal vs. commercial distribution classification, static deployment registry, grouped navigation composition, shared platform contracts, and authorization boundaries for SaaS Engine's single-deployment multi-product architecture.

> **Scope Note:** Milestones 03.2 and 03.3 establish code-level module registration, composition, the customer-facing product catalog, and operational organization access control. Subscriptions, billing plans, payment processing, usage metering, platform-admin UI, and dynamic plugin loading belong to later milestones.

---

## 1. Platform Core vs. Product Modules

SaaS Engine operates as a **single-deployment modular monolith** backed by a shared Supabase PostgreSQL database with Row-Level Security (RLS). Authentication, organizations, and memberships are platform primitives — never commercial product modules.

| Layer               | Location (in `apps/console/src/`)                                                                                    | Ownership & Responsibilities                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Platform Core**   | `lib/platform/`, `lib/auth/`, `lib/organizations/`, `lib/profiles/`, `lib/supabase/`, `components/console-shell.tsx` | Identity (`getPlatformUser`), tenants (`organizations`), `active_organization_id`, catalog/access resolver, RLS clients, shell.  |
| **Product Modules** | `modules/<product>/`, `lib/<product>/`, `components/<product>/`, `app/<product>/`                                    | Product-specific manifest (`internal` or `commercial`), Zod schemas, errors, server data access, actions, UI, routes, and tests. |

### Reference Product Module: Projects

`Projects` is the first internal reference module registered through this contract (`distribution: "internal"`):

- Manifest: [`apps/console/src/modules/projects/manifest.ts`](../apps/console/src/modules/projects/manifest.ts)
- Entrypoint boundary: [`apps/console/src/modules/projects/index.ts`](../apps/console/src/modules/projects/index.ts)
- Domain logic: `apps/console/src/lib/projects/`
- UI & Routes: `apps/console/src/components/projects/` & `apps/console/src/app/projects/`

---

## 2. Module Manifest Contract

Defined in [`apps/console/src/lib/platform/contracts.ts`](../apps/console/src/lib/platform/contracts.ts) and validated via Zod in [`apps/console/src/lib/platform/modules.ts`](../apps/console/src/lib/platform/modules.ts):

```ts
export interface ProductModuleManifest {
  id: string; // Unique 2–48 char lowercase slug (e.g. "projects")
  name: string; // Display name shown to users
  description: string; // Concise capability summary
  version: string; // Semver string (e.g. "1.0.0")
  distribution: "internal" | "commercial";
  baseRoute: string; // Normalized app-relative prefix (e.g. "/projects")
  icon: ModuleIconName; // Safe icon identifier resolved by ConsoleShell
  status: ModuleStatus; // "active" | "beta" | "deprecated" | "disabled"
  requiredCapabilities: readonly PlatformCapability[];
  navigation: readonly ProductNavigationItem[];
  metadata?: Readonly<Record<string, string>>;
}
```

Manifests are pure declarative TypeScript objects — never stored as executable code, functions, or untrusted user input in PostgreSQL.

---

## 3. Static Registry Architecture

Implemented in [`apps/console/src/lib/platform/registry.ts`](../apps/console/src/lib/platform/registry.ts):

- `PRODUCT_MODULE_REGISTRY` is compiled statically via `createProductRegistry([projectsModuleManifest])`.
- Startup validation enforces:
  - Valid Zod manifest shape and semver version.
  - Unique `module.id` across all registered modules.
  - Unique navigation item `id` and `href` values.
  - Normalized application-relative routes starting with single `/` (no `//`, protocols, queries, hashes, or trailing slashes).
  - Non-conflicting routes against both other product modules and reserved core routes (`CORE_RESERVED_ROUTES`: `/`, `/status`, `/dashboard`, `/profile`, `/organizations`, `/auth`, `/api`, `/invitations`).
  - Every module navigation `href` remains within its own `baseRoute`.
- Public lookup helpers:
  - `listRegisteredProductModules()`
  - `getRegisteredProductModule(moduleId)`
  - `isProductModuleInstalled(moduleId)`
  - `getRegisteredProductBaseRoutes()`
  - `getInstalledProductNavigation(isModuleVisible?)`

The registry describes **code installed in the deployment** only — never customer subscriptions or authorization.

---

## 4. Navigation & Route Composition

### Navigation Groups

[`RootLayout`](../apps/console/src/app/layout.tsx) queries `getInstalledProductNavigation()` server-side for authenticated sessions and passes the resolved navigation items to [`ConsoleShell`](../apps/console/src/components/console-shell.tsx), which composes two distinct groups:

1. **Platform** (`id="platform"`): `Overview`, `Platform Status`, and `Dashboard` / `Organizations` / `Profile` (or guest auth routes). Owned exclusively by platform core.
2. **Products** (`id="products"`): Dynamically populated from registered product module contributions. Projects appears here via `projectsModuleManifest` rather than hardcoded sidebar arrays.

### Route Ownership & Proxy Protection

- Product modules own their App Router segments under `apps/console/src/app/<product>/` (e.g., `/projects`, `/projects/new`, `/projects/[slug]`).
- Shared layout chrome, session refresh, and active organization switching stay in `RootLayout` + `ConsoleShell`.
- [`apps/console/src/lib/auth/redirects.ts`](../apps/console/src/lib/auth/redirects.ts) merges `CORE_PROTECTED_ROUTE_PREFIXES` with `getRegisteredProductBaseRoutes()`, so registered product base routes are automatically protected by Next.js Proxy session enforcement.
- Explicit resource routes (`/projects/[slug]`) and mutations (`projectId`) resolve active organization context cleanly while independently verifying membership and roles through PostgreSQL RLS.

---

## 5. Shared Platform Contracts

Product modules consume stable platform interfaces instead of reaching into internal auth/organization implementation modules:

- **Client/Server Shared Types & Helpers** ([`contracts.ts`](../apps/console/src/lib/platform/contracts.ts)):
  - `ProductModuleManifest`, `PlatformCapability`, `PlatformOrganizationRole`, `DatabaseErrorLike`, `PLATFORM_SLUG_REGEX`, `generatePlatformSlug`, `ProductAccessDecision`, `PlatformAdminContext`.
- **Server-Only Contracts** ([`contracts.server.ts`](../apps/console/src/lib/platform/contracts.server.ts)):
  - `getPlatformUser()`, `requirePlatformUser(returnTo)`
  - `getPlatformActiveOrganizationContext()`, `resolvePlatformActiveOrganization(supabase, user)`
  - `createPlatformSupabaseClient()` (authenticated RLS-enforced client; never service-role)
  - `resolveProductAccess(...)` & `getPlatformAdminContext()`

---

## 6. Product-Access & Platform-Admin Integration Boundaries

### Product Access Decision Chain (Future Entitlements)

A future subscription/entitlement resolver must evaluate five independent layers in order — never treating static installation alone as customer authorization:

1. **Module installed in deployment**: `isProductModuleInstalled(moduleId)` (static registry).
2. **Product listed in catalog**: Active catalog offering for the platform.
3. **Organization subscription active**: Customer tenant (`organization_id`) has an active subscription.
4. **Organization entitlement active**: Plan/add-on entitles the tenant to the product or capability.
5. **User & DB authorization**: User holds required `OrganizationRole` and PostgreSQL RLS permits the operation.

In Milestone 03.2, `resolveProductAccess()` checks installation, module `status !== "disabled"`, authentication, and active organization presence (`installed_no_subscription_enforced`) while database RLS remains the authoritative security boundary.

### Platform Administration Separation

Internal platform operators (e.g., future SaaS support/admin tooling) are strictly separate from customer tenant roles:

- Organization `owner` or `admin` roles **never** grant platform administration privileges.
- Module registration **never** grants administrative privileges.
- `getPlatformAdminContext()` returns `{ isPlatformAdmin: false, adminRole: null }` until dedicated platform-admin provisioning is implemented.

---

## 7. Preventing Cross-Product Coupling & Adding New Modules

### Boundary Rules

ESLint rules in [`apps/console/eslint.config.mjs`](../apps/console/eslint.config.mjs) (`no-restricted-imports`) paired with Vitest checks in [`product-modules.test.ts`](../apps/console/src/lib/__tests__/product-modules.test.ts) enforce:

- Platform core files must not import `@/lib/<product>/*`, `@/components/<product>/*`, or `@/modules/<product>/*` (only `src/lib/platform/registry.ts` imports module manifests).
- Product modules must never import another product module's domain, components, or actions; all cross-cutting needs go through `@/lib/platform/contracts*` or future shared packages.

### Checklist: Adding a New Product Module

1. Create a forward-only SQL migration (`supabase/migrations/`) with `organization_id` FK (`ON DELETE CASCADE`), RLS policies using `private.is_organization_member` / `private.has_organization_role`, column-level grants, and guard triggers. Regenerate types with `pnpm supabase:types`.
2. Implement isolated domain logic under `src/lib/<module>/` consuming `@/lib/platform/contracts` and `@/lib/platform/contracts.server`.
3. Create UI components under `src/components/<module>/` and App Router routes under `src/app/<module>/`.
4. Add `src/modules/<module>/manifest.ts` declaring a unique `id`, valid `baseRoute`, `requiredCapabilities`, and navigation entries.
5. Import and add the manifest to `PRODUCT_MODULE_REGISTRY` in `src/lib/platform/registry.ts`.
6. Update ESLint isolation overrides in `apps/console/eslint.config.mjs` to block cross-module imports.
7. Add unit tests, real PostgreSQL RLS integration tests (`pnpm test:db`), and Playwright E2E tests.
