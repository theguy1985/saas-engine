# ADR 0008: Commercial Product Catalog & Organization Access Control

- **Status:** Accepted
- **Date:** 2026-12-02
- **Milestone:** 03.3 — Product Catalog & Organization Product Access

---

## Context

With Milestone 03.2 establishing code-level static module registration, the platform needed a clear boundary separating deployment capabilities, customer-facing catalog offerings, and tenant operational access — without introducing premature billing tables, payment providers, or forcing internal workspace modules like `Projects` through commercial entitlement checks.

---

## Decision

1. **Explicit Module Classification (`distribution: "internal" | "commercial"`)**:
   - Every `ProductModuleManifest` declares its `distribution` explicitly.
   - `Projects` is classified `"internal"` and operates independently of `platform_products` and `organization_product_access`.
   - Customer-facing catalog queries validate that catalog entries correspond strictly to installed, enabled `"commercial"` modules (`checkCatalogModuleConsistency`), preventing missing or internal modules from appearing as commercial offerings.

2. **Two Separated Database Tables (`platform_products` & `organization_product_access`)**:
   - `public.platform_products` stores catalog metadata and lifecycle state (`draft`, `published`, `retired`) governed by a transition-validation trigger; RLS limits authenticated reads strictly to `'published'` rows.
   - `public.organization_product_access` stores organization-scoped operational status (`enabled`, `suspended`, `revoked`) with `UNIQUE (organization_id, product_id)`, `ON DELETE CASCADE` from `organizations`, and `ON DELETE RESTRICT` from `platform_products` to preserve access history.
   - Both tables revoke all client `INSERT`/`UPDATE`/`DELETE` privileges so organization owners and members cannot self-grant products.

3. **Fail-Closed Server Resolver & Shared Commercial Guard**:
   - `resolveProductAccess()` checks deployment installation, commercial classification, verified auth & org membership, published catalog state, and enabled organization access using authenticated RLS queries (never service-role credentials or module registration alone).
   - `getAuthorizedProductNavigation()` and `requireCommercialProductRoute()` consume this resolver cleanly to align sidebar visibility and direct-URL access enforcement.

---

## Consequences

- Adding commercial products later (or billing/entitlement automation) only requires inserting catalog metadata and updating `organization_product_access` rows via server/admin provisioning workflows.
- `Projects` preserves all existing behavior without artificial catalog coupling.
