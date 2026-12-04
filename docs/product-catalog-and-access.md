# Product Catalog & Organization Product Access

[← Back to Documentation Catalogue](README.md)

This guide documents **Milestone 03.3** — the separation between deployment module registration, customer-facing commercial product catalog metadata (`public.platform_products`), organization-level product access control (`public.organization_product_access`), and fail-closed server-side authorization.

> **Scope Note:** This milestone establishes product catalog visibility and operational access control only. It deliberately omits subscriptions, payments, billing plans, invoices, usage metering, and platform-admin catalog/access UI.

---

## 1. Static Registry vs. Database Product Catalog

SaaS Engine separates **deployment capabilities** from **commercial offerings** and **customer tenant access**:

| Concept                         | Authoritative Source                                  | Question Answered                                                              |
| ------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Product Module Registry**     | Code (`apps/console/src/lib/platform/registry.ts`)    | What modules are compiled and installed in this deployment?                    |
| **Distribution Classification** | Manifest (`distribution: "internal" \| "commercial"`) | Is this module an internal reference/workspace tool or a commercial product?   |
| **Product Catalog**             | PostgreSQL (`public.platform_products`)               | What commercial products are currently offered (`published`) by the platform?  |
| **Organization Access**         | PostgreSQL (`public.organization_product_access`)     | Which commercial products can a specific customer organization currently use?  |
| **Resource & Role RBAC/RLS**    | PostgreSQL RLS + domain permissions                   | What actions may a signed-in member perform inside a specific tenant resource? |

No executable code, route handlers, or dynamic imports are ever stored in PostgreSQL. The static code registry remains the sole authority for executable module code.

---

## 2. Internal vs. Commercial Classification

Every `ProductModuleManifest` declares `distribution: "internal" | "commercial"`:

- **`internal`** (e.g. `projects`): Reference modules or workspace capabilities included automatically with customer organizations. They **must not** require `platform_products` entries or `organization_product_access` rows, and they are excluded from `/products`.
- **`commercial`**: Products eligible to appear in the customer catalog (`/products`) once published in `public.platform_products`, and accessible only to organizations holding an `'enabled'` `organization_product_access` record.

### Registry / Catalog Consistency (`checkCatalogModuleConsistency`)

Before surfacing a published catalog row to customers (`listCustomerProductCatalog`), server-side code validates consistency against the installed module registry:

- **Missing installed module (`missing_installed_module`)**: A DB row whose `module_id` is absent from `PRODUCT_MODULE_REGISTRY` is never treated as executable and is excluded safely.
- **Internal module leak (`internal_module_in_catalog`)**: A catalog row referencing an `internal` module is rejected cleanly from customer catalog listings.
- **Disabled module (`module_disabled`)**: Disabled modules (`status: "disabled"`) are excluded from customer availability and route access.

Catalog entries are never auto-created blindly for every installed module.

---

## 3. Catalog Lifecycle & Organization Product Access Model

### `public.platform_products`

- Columns: `id` (`uuid`), unique validated `module_id` (`text`), `name` (`1..120` chars), optional `description` (`<= 2000` chars), `status` (`catalog_product_status`: `'draft' | 'published' | 'retired'`), `created_at`, `updated_at`.
- Transition guard (`private.guard_platform_product_changes()`):
  - `module_id` is immutable.
  - `'draft'` may transition to `'published'` or `'retired'`.
  - `'published'` may transition to `'retired'` (cannot revert backward to `'draft'`).
  - `'retired'` is terminal.
- RLS: `SELECT` is permitted to `authenticated` **only** where `status = 'published'`. `draft` and `retired` rows are invisible to customer queries. Zero client `INSERT`, `UPDATE`, or `DELETE` grants.

### `public.organization_product_access`

- Columns: `id` (`uuid`), `organization_id` (`REFERENCES public.organizations(id) ON DELETE CASCADE`), `product_id` (`REFERENCES public.platform_products(id) ON DELETE RESTRICT`), `status` (`organization_product_access_status`: `'enabled' | 'suspended' | 'revoked'`), `enabled_at`, `suspended_at`, `revoked_at`, `created_at`, `updated_at`.
- Unique invariant: `UNIQUE (organization_id, product_id)`.
- Operational access belongs to the **organization** (`organization_id`), never to individual users.
- RLS: Organization members may `SELECT` their own organization's access rows (`private.is_organization_member(organization_id)`). Zero client `INSERT`, `UPDATE`, or `DELETE` grants ensure neither members nor organization `owner`s can grant themselves commercial products.

---

## 4. Product Access Resolver (`resolveProductAccess`)

Implemented in [`apps/console/src/lib/platform/contracts.server.ts`](../apps/console/src/lib/platform/contracts.server.ts) (backed by pure matrix evaluator [`catalog.ts`](../apps/console/src/lib/platform/catalog.ts)), `resolveProductAccess()` always **fails closed** using authenticated identity (`auth.getUser()`) and RLS-enforced Supabase queries:

| Denial / Grant Reason              | Meaning                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| `module_not_installed`             | No registered module matches `moduleId` in the current deployment                    |
| `module_disabled`                  | Module exists in deployment registry but is disabled (`status: "disabled"`)          |
| `internal_module`                  | Module has `distribution: "internal"` (commercial entitlement check is inapplicable) |
| `unauthenticated`                  | Caller has no verified session (`supabase.auth.getUser()`)                           |
| `organization_membership_required` | No active organization or caller is not a member of target `organizationId`          |
| `product_not_published`            | No `'published'` row exists in `public.platform_products` for `moduleId`             |
| `organization_access_missing`      | Organization has no row in `public.organization_product_access`                      |
| `product_suspended`                | Organization access record is `'suspended'`                                          |
| `product_revoked`                  | Organization access record is `'revoked'`                                            |
| `access_granted`                   | Commercial module installed, published, member verified, and org access `'enabled'`  |

---

## 5. Navigation Filtering, Route Guards & `/products`

- **Navigation Filtering (`getAuthorizedProductNavigation`)**: `RootLayout` filters `Products` sidebar navigation for the user's active organization:
  - `internal` modules (`Projects`) remain visible without catalog/access rows.
  - `commercial` modules are visible only when `resolveProductAccess()` returns `access_granted`.
- **Shared Route Guard (`requireCommercialProductRoute`)**: Commercial product routes call `requireCommercialProductRoute({ moduleId, returnTo })`, independently authenticating the user, resolving organization membership, and verifying enabled commercial access so direct URL requests cannot bypass enforcement.
- **Customer Catalog Page (`/products`)**: Protected by Next.js Proxy (`CORE_PROTECTED_ROUTE_PREFIXES`), listing published commercial products and the active organization's availability state (`Enabled`, `Not Enabled`, `Suspended`, `Revoked`, or `Organization Required`) without showing internal modules or payment flows.

---

## 6. Operational Provisioning & Platform Administration (Milestone 03.4)

Since **Milestone 03.4**, internal operators provision catalog entries and customer organization product access through the database-backed **Platform Administration Console** (`/platform-admin`), powered by narrow scoped `SECURITY DEFINER` PostgreSQL RPCs (`admin_save_platform_product`, `admin_set_organization_product_access`) and recorded in the append-only audit trail (`public.platform_admin_audit_events`).

- See [Platform Administration & Product Operations](platform-administration.md) for bootstrap configuration (`PLATFORM_ADMIN_EMAIL_ALLOWLIST`), role separation (`super_admin` vs. `operator`), CLI bootstrap (`pnpm platform:bootstrap-admin`), and security guarantees.
- Because client `INSERT`/`UPDATE`/`DELETE` privileges remain revoked on `public.platform_products` and `public.organization_product_access`, customer users and organization owners still cannot bypass operational provisioning.

---

## 7. Future Subscription & Entitlement Integration Boundary

Operational `organization_product_access` intentionally records **only whether an organization currently holds enabled, suspended, or revoked operational access**. It is **not** proof of payment, a billing plan, or a feature entitlement ledger.

In upcoming milestones, billing/subscription services will drive `organization_product_access` state transitions (e.g., activating on paid subscription, suspending on payment delinquency, revoking on cancellation) and layer granular plan entitlements on top of `resolveProductAccess()` without changing tenant RLS or product route guards.
