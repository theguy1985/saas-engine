# Database Schema, Multi-Tenancy & Row-Level Security

[← Back to Documentation Catalogue](README.md)

This guide documents the PostgreSQL schema, multi-tenancy model, Row-Level Security (RLS) policies, security functions, migration workflow, type generation, and security verification tests implemented across **Milestones 02.1, 02.3, 02.4, 03.1–03.5, and 04.1**.

> **Scope Note:** Payment processing, checkout, pricing plans, invoices, usage metering, and subscription-to-access entitlements belong to subsequent milestones.

---

## 1. Entity Relationships

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1:1 (CASCADE DELETE)"
  AUTH_USERS ||--o{ ORGANIZATIONS : "created_by (SET NULL)"
  AUTH_USERS ||--o{ ORGANIZATION_MEMBERSHIPS : "1:N (CASCADE DELETE)"
  AUTH_USERS ||--o{ PROJECTS : "created_by"
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERSHIPS : "1:N (CASCADE DELETE)"
  ORGANIZATIONS ||--o{ PROFILES : "active_organization_id (SET NULL)"
  ORGANIZATIONS ||--o{ PROJECTS : "1:N (CASCADE DELETE)"

  PROFILES {
    uuid id PK,FK
    text display_name
    text avatar_url
    uuid active_organization_id FK
    timestamptz created_at
    timestamptz updated_at
  }

  ORGANIZATIONS {
    uuid id PK
    text name
    text slug UK
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }

  ORGANIZATION_MEMBERSHIPS {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    organization_role role
    timestamptz created_at
    timestamptz updated_at
  }

  PROJECTS {
    uuid id PK
    uuid organization_id FK
    text name
    text slug
    text description
    project_status status
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }

  PLATFORM_PRODUCTS {
    uuid id PK
    text module_id UK
    text name
    text description
    catalog_product_status status
    timestamptz created_at
    timestamptz updated_at
  }

  ORGANIZATION_PRODUCT_ACCESS {
    uuid id PK
    uuid organization_id FK
    uuid product_id FK
    organization_product_access_status status
    timestamptz enabled_at
    timestamptz suspended_at
    timestamptz revoked_at
    timestamptz created_at
    timestamptz updated_at
  }
```

### Tables & Constraints

| Table                                     | Purpose                                                           | Key Constraints & Indexes                                                                                                                                                                                                                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `public.profiles`                         | Application profile strictly coupled to `auth.users(id)`          | `id` PK & FK -> `auth.users(id) ON DELETE CASCADE`, nullable `active_organization_id` FK -> `public.organizations(id) ON DELETE SET NULL` (partial index `profiles_active_organization_id_idx`). No credentials stored here.                                                                           |
| `public.organizations`                    | Multi-tenant organization record                                  | `id` PK (`gen_random_uuid()`), `name` non-blank (`1..120` chars), `slug` unique (`2..63` chars, `^[a-z0-9]+(?:-[a-z0-9]+)*$`), `created_by` FK.                                                                                                                                                        |
| `public.organization_memberships`         | Connects users to organizations with an explicit role             | `id` PK, `organization_id` FK (`ON DELETE CASCADE`), `user_id` FK (`ON DELETE CASCADE`), `UNIQUE (organization_id, user_id)`, index on `user_id`.                                                                                                                                                      |
| `public.organization_invitations`         | Organization-scoped token-hashed invitations                      | `id` PK, `organization_id` FK (`ON DELETE CASCADE`), normalized `email`, non-owner `role`, unique `token_hash` (excluded from client `SELECT`), `invitation_status` (`pending \| accepted \| revoked \| expired`), partial unique `(organization_id, email) WHERE status = 'pending'`.                 |
| `public.projects`                         | Organization-scoped workspace project resources                   | `id` PK, `organization_id` FK (`ON DELETE CASCADE`), `UNIQUE (organization_id, slug)`, `project_status` (`active \| archived`), listing index `projects_org_status_created_idx (organization_id, status, created_at DESC, id DESC)`.                                                                   |
| `public.platform_products`                | Published commercial product catalog metadata                     | `id` PK, `module_id` unique (`^[a-z][a-z0-9-]{1,47}$`), `name` (`1..120` chars), `catalog_product_status` (`draft \| published \| retired`), index `(status, name, id)`.                                                                                                                               |
| `public.organization_product_access`      | Operational per-organization product access control               | `id` PK, `organization_id` FK (`ON DELETE CASCADE`), `product_id` FK (`ON DELETE RESTRICT`), `UNIQUE (organization_id, product_id)`, status timestamp checks, index `(organization_id, status, product_id)`.                                                                                           |
| `public.platform_administrators`          | Internal platform operator identities (`super_admin \| operator`) | `id` PK, `user_id` unique FK -> `auth.users(id) ON DELETE CASCADE`, `platform_admin_role` (`super_admin \| operator`), `platform_admin_status` (`active \| revoked`), partial index `(status, role)`.                                                                                                  |
| `public.platform_admin_audit_events`      | Append-only audit log for platform administration ops             | `id` PK, `actor_user_id` FK (`ON DELETE SET NULL`), validated `action`/`target_type`/`target_id`, bounded JSON object `metadata` (`<= 4096` bytes), immutable via `BEFORE UPDATE OR DELETE` trigger.                                                                                                   |
| `public.organization_subscriptions`       | Organization-owned commercial product subscriptions               | `id` PK, `organization_id` FK (`ON DELETE RESTRICT`), `product_id` FK (`ON DELETE RESTRICT`), compound `(plan_id, product_id)` / `(plan_price_id, plan_id)` FKs, `currency_snapshot` FK -> `iso_4217_currencies`, immutable commercial snapshots, partial unique open `(organization_id, product_id)`. |
| `public.organization_subscription_events` | Append-only subscription lifecycle audit ledger                   | `id` PK, `subscription_id` FK (`ON DELETE RESTRICT`), `organization_id` FK (`ON DELETE RESTRICT`), `event_type` (`^subscription\.[a-z0-9_]+$`), `subscription_actor_type`, immutable via `BEFORE UPDATE OR DELETE` trigger.                                                                            |
| `public.iso_4217_currencies`              | Authoritative active ISO 4217 circulating currency allowlist      | `code` PK (`^[A-Z]{3}$`), `minor_units` (`0..4`), `is_active` boolean (153 active SIX ISO 4217 Table A.1 edition `2026-09-17` currencies + 2 inactive Table A.3 historical rows `ANG`, `BGN`; updated exclusively via forward-only migrations).                                                        |
| `public.product_plans`                    | Commercial product plan tiers (`draft \| published \| archived`)  | `id` PK, `product_id` FK (`ON DELETE RESTRICT`), `UNIQUE (product_id, code)`, `UNIQUE (id, product_id)`, internal `'projects'` rejected by trigger.                                                                                                                                                    |
| `public.product_plan_prices`              | Versioned plan prices in integer minor units                      | `id` PK, `plan_id` FK (`ON DELETE RESTRICT`), `currency` FK -> `iso_4217_currencies`, `unit_amount_minor bigint`, GiST non-overlapping published effective-period exclusion constraint.                                                                                                                |

---

## 2. Organization Membership Model & Role Definitions

Memberships use the explicit PostgreSQL enum `public.organization_role`:

| Role     | Intended Scope                                                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owner`  | Full organization control: read/update/delete organization, add/promote/demote/remove any member (except last owner).                                       |
| `admin`  | Operational management: read/update organization details, add `member` users, remove `member` users. Cannot promote/demote roles or remove `owner`/`admin`. |
| `member` | Standard tenant member: read organization details and organization memberships, and voluntarily leave the organization (`DELETE` own membership).           |

### Invariants Enforced in PostgreSQL

1. **No orphan profiles**: Profiles reference `auth.users(id) ON DELETE CASCADE` and cannot be inserted or deleted directly by `anon` or `authenticated`.
2. **Atomic organization creation**: Direct `INSERT` on `public.organizations` is disabled for clients. Callers use `public.create_organization(org_name, org_slug)`, which creates the organization and assigns `auth.uid()` as `owner` in one transaction.
3. **No duplicate memberships**: `UNIQUE (organization_id, user_id)` prevents duplicate membership rows while allowing a user to belong to multiple organizations.
4. **Immutable membership identity**: `organization_id` and `user_id` on an existing `organization_memberships` row cannot be modified.
5. **Last-owner protection**: Demoting or deleting the final `owner` of an existing organization is rejected by a `BEFORE UPDATE OR DELETE` trigger (`private.guard_organization_membership_changes`), serialized with `SELECT ... FOR UPDATE` on the parent organization row. Deleting the entire organization cascades cleanly.

---

## 3. Row-Level Security (RLS) & Least-Privilege Grants

RLS is enabled on `profiles`, `organizations`, and `organization_memberships`. `anon` has zero table or function privileges and fails closed on all operations. Identity is always derived from `auth.uid()`—never from user-editable JWT metadata.

| Table                                     | `SELECT`                                                                                       | `INSERT`                                                                                                                        | `UPDATE`                                                                                                         | `DELETE`                                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `public.profiles`                         | Own row only (`id = auth.uid()`)                                                               | Denied for clients (provisioned via `auth.users` trigger)                                                                       | Own row only; column grant restricted to `(display_name, avatar_url, active_organization_id)`                    | Denied for clients (cascades from `auth.users`)                                                                  |
| `public.organizations`                    | Members of the organization                                                                    | Denied directly; must use `public.create_organization()`                                                                        | `owner` or `admin` of the organization; column grant restricted to `(name, slug)`                                | `owner` of the organization only                                                                                 |
| `public.organization_memberships`         | Members of the same organization                                                               | `owner` (any role) or `admin` (`role = 'member'` only)                                                                          | `owner` only; column grant restricted to `(role)` (last owner protected by trigger)                              | `owner` (any member), `admin` (`member` rows only), or self-leave (`user_id = auth.uid()`); last owner protected |
| `public.organization_invitations`         | `owner` or `admin` (`token_hash` excluded)                                                     | Denied directly; must use `create_organization_invitation()`                                                                    | Denied directly; must use `revoke_organization_invitation()` / `accept_organization_invitation()`                | Denied for clients (cascades from `organizations`)                                                               |
| `public.projects`                         | Members of the organization                                                                    | Members (`created_by = auth.uid()`, `status = 'active'`); column grant `(organization_id, name, slug, description, created_by)` | Members (`name`, `slug`, `description`); `owner`/`admin` only for `status` transitions (`guard_project_changes`) | Denied for clients (cascades when parent organization is deleted)                                                |
| `public.platform_products`                | Published rows only (`status = 'published'`); or all rows via `admin_list_platform_products()` | Denied for clients (managed via `super_admin` RPCs)                                                                             | Denied for clients (managed via `super_admin` RPCs)                                                              | Denied for clients                                                                                               |
| `public.organization_product_access`      | Members of the organization; or active admins via RPCs                                         | Denied for clients (managed via admin RPCs)                                                                                     | Denied for clients (managed via admin RPCs)                                                                      | Denied for clients (cascades when parent organization is deleted)                                                |
| `public.platform_administrators`          | Own row or active `super_admin`                                                                | Denied for clients (`bootstrap` / `super_admin` RPCs only)                                                                      | Denied for clients (`super_admin` RPCs; last active `super_admin` protected)                                     | Denied for clients                                                                                               |
| `public.platform_admin_audit_events`      | Active `super_admin` or `operator` only                                                        | Denied for clients (written server/RPC-side)                                                                                    | Denied (`BEFORE UPDATE OR DELETE` trigger blocks all edits)                                                      | Denied (`BEFORE UPDATE OR DELETE` trigger blocks all deletes)                                                    |
| `public.organization_subscriptions`       | Members of the organization (`is_organization_member`)                                         | Denied for clients (created via private lifecycle routines)                                                                     | Denied for clients (transitioned via private lifecycle routines)                                                 | Denied for clients (`ON DELETE RESTRICT` preserves commercial history)                                           |
| `public.organization_subscription_events` | Members of the organization (`is_organization_member`)                                         | Denied for clients (written atomically on lifecycle transitions)                                                                | Denied (`BEFORE UPDATE OR DELETE` trigger blocks all edits)                                                      | Denied (`BEFORE UPDATE OR DELETE` trigger blocks all deletes)                                                    |
| `public.iso_4217_currencies`              | Authenticated users (`auth.uid() IS NOT NULL`)                                                 | Denied for clients (updated exclusively via forward-only migrations)                                                            | Denied for clients (updated exclusively via forward-only migrations)                                             | Denied for clients (`ON DELETE RESTRICT` FKs from prices/snapshots)                                              |
| `public.product_plans`                    | Published plans of published products, plus plans referenced by caller's org subscriptions     | Denied for clients (managed via `super_admin` RPCs)                                                                             | Denied for clients (managed via `super_admin` RPCs)                                                              | Denied for clients (`ON DELETE RESTRICT` preserves referenced plans)                                             |
| `public.product_plan_prices`              | Published prices of published plans/products, plus prices referenced by caller's subscriptions | Denied for clients (managed via `super_admin` RPCs)                                                                             | Denied for clients (managed via `super_admin` RPCs; published immutable)                                         | Denied for clients (`ON DELETE RESTRICT` preserves referenced prices)                                            |

---

## 4. Database Functions & Triggers

Internal helper and trigger functions live in the non-exposed `private` schema (excluded from PostgREST API exposure and generated TypeScript types). All security-sensitive functions set `SET search_path = ''` and use fully qualified object names.

| Function                                                      | Type / Privilege                               | Purpose                                                                                                                                         |
| ------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.set_updated_at()`                                    | `BEFORE UPDATE` trigger (`INVOKER`)            | Refreshes `updated_at := now()` on `profiles`, `organizations`, and `organization_memberships`.                                                 |
| `private.handle_new_user()`                                   | `AFTER INSERT` trigger (`DEFINER`)             | Provisions a `public.profiles` row when Supabase Auth creates a user in `auth.users`.                                                           |
| `private.validate_active_organization_membership()`           | `BEFORE INSERT/UPDATE` (`DEFINER`)             | Rejects non-null `active_organization_id` updates when `NEW.id` is not an organization member (`FOR SHARE`).                                    |
| `private.is_organization_member(target_organization_id)`      | RLS helper (`STABLE DEFINER`)                  | Checks membership for `auth.uid()` without triggering recursive RLS evaluation.                                                                 |
| `private.has_organization_role(target_organization_id, ...)`  | RLS helper (`STABLE DEFINER`)                  | Checks role membership for `auth.uid()` without triggering recursive RLS evaluation.                                                            |
| `private.guard_organization_membership_changes()`             | `BEFORE UPDATE/DELETE` (`DEFINER`)             | Locks `organization_id`/`user_id` immutability and prevents demoting or removing the last owner.                                                |
| `private.guard_project_changes()`                             | `BEFORE UPDATE` (`DEFINER`)                    | Keeps `organization_id` / `created_by` immutable and enforces `owner`/`admin`-only `status` transitions.                                        |
| `private.guard_platform_product_changes()`                    | `BEFORE UPDATE` (`INVOKER`)                    | Locks immutable `module_id` and enforces controlled `draft -> published -> retired` catalog transitions.                                        |
| `private.guard_organization_product_access_changes()`         | `BEFORE UPDATE` (`INVOKER`)                    | Keeps `organization_id` and `product_id` immutable on existing `organization_product_access` records.                                           |
| `public.create_organization(org_name, org_slug)`              | Public RPC (`DEFINER`, `authenticated`)        | Atomically creates an organization and assigns `auth.uid()` as initial `owner`.                                                                 |
| `public.is_organization_slug_available(candidate_slug)`       | Public RPC (`STABLE DEFINER`, `authenticated`) | Checks slug availability without exposing organizations to non-members.                                                                         |
| `public.get_organization_members(target_organization_id)`     | Public RPC (`STABLE DEFINER`, `authenticated`) | Scoped teammate projection (`user_id`, `display_name`, `avatar_url`, `role`, `joined_at`).                                                      |
| `public.create_organization_invitation(...)`                  | Public RPC (`DEFINER`, `authenticated`)        | Creates token-hashed pending invitation after validating owner/admin authority.                                                                 |
| `public.revoke_organization_invitation(target_invitation_id)` | Public RPC (`DEFINER`, `authenticated`)        | Revokes a pending invitation (owners: any; admins: `member` invites only).                                                                      |
| `public.get_organization_invitation_preview(token_hash)`      | Public RPC (`STABLE DEFINER`, `authenticated`) | Returns org metadata only when caller's `auth.users.email` matches the invitation.                                                              |
| `public.accept_organization_invitation(token_hash)`           | Public RPC (`DEFINER`, `authenticated`)        | Atomically creates membership and marks invitation `accepted` after email & expiry checks.                                                      |
| `private.is_active_platform_admin(allowed_roles)`             | RLS / RPC helper (`STABLE DEFINER`)            | Verifies `auth.uid()` holds an `'active'` matching platform admin role in PostgreSQL.                                                           |
| `private.guard_platform_administrator_changes()`              | `BEFORE UPDATE` (`DEFINER`)                    | Keeps `user_id` immutable and rejects demoting or revoking the last active `super_admin`.                                                       |
| `private.block_platform_audit_mutation()`                     | `BEFORE UPDATE/DELETE` (`INVOKER`)             | Enforces append-only immutability (`42501`) on `public.platform_admin_audit_events`.                                                            |
| `private.bootstrap_platform_administrator(target_user_id)`    | Private (`DEFINER`, direct SQL only)           | Idempotently provisions initial `'super_admin'`, rejects `'revoked'` accounts, records bootstrap audit event.                                   |
| `public.admin_*` platform operation RPCs                      | Public RPCs (`DEFINER`, `authenticated`)       | Narrow catalog, org summary, product-access, and admin lifecycle operations verified by role + atomic audit.                                    |
| `public.admin_get_product_access_summary()`                   | Public RPC (`STABLE DEFINER`, `authenticated`) | Returns aggregate enabled/suspended/revoked counts per `product_id` for active admins (zero tenant PII).                                        |
| `public.admin_list_audit_actors()`                            | Public RPC (`STABLE DEFINER`, `authenticated`) | Returns read-only `(user_id, email, display_name)` labels for audit filtering by active admins.                                                 |
| `private.guard_organization_subscription_changes()`           | `BEFORE INSERT/UPDATE` (`DEFINER`)             | Enforces published-product eligibility, rejects internal `'projects'`, enforces full 7×7 transitions and cancellation-only same-status updates. |
| `private.is_valid_subscription_event_metadata(p_metadata)`    | `IMMUTABLE` helper (`INVOKER`)                 | Validates subscription event metadata (`<= 16` keys, scalar values, `<= 4096` bytes) with punctuation normalization for sensitive keys.         |
| `private.resolve_and_verify_subscription_actor(...)`          | Private helper (`DEFINER`, internal SQL only)  | Derives human actors strictly from `auth.uid()` (`authenticated` session), rejects forged IDs when `auth.uid() IS NULL`, verifies roles.        |
| `private.block_subscription_event_mutation()`                 | `BEFORE UPDATE/DELETE` (`INVOKER`)             | Enforces append-only immutability (`42501`) on `public.organization_subscription_events`.                                                       |
| `private.create_organization_subscription(...)`               | Private (`DEFINER`, internal SQL only)         | Verifies actor & metadata, atomically initializes a subscription and appends its initial lifecycle event (never modifies product access).       |
| `private.transition_organization_subscription(...)`           | Private (`DEFINER`, internal SQL only)         | Locks subscription (`FOR UPDATE`), verifies actor & metadata, tracks `cancel_requested_at` vs. `canceled_at`, and appends immutable history.    |

---

## 5. Migrations, Type Generation & Security Tests

Ensure Docker and local Supabase are running (`pnpm supabase:start`) and `apps/console/.env.local` is configured.

```bash
# 1. Create a new migration (for future changes)
pnpm exec supabase migration new <description>

# 2. Apply pending local migrations
pnpm exec supabase migration up

# Or reset local database from scratch (applies all migrations + supabase/seed.sql)
pnpm supabase:reset

# 3. Regenerate TypeScript database types (writes apps/console/src/types/database.types.ts atomically)
pnpm supabase:types

# 4. Run database schema & real PostgreSQL/Supabase RLS security tests
#    (also executed automatically in CI via the `db-security` job in `.github/workflows/ci.yml`)
pnpm test:db

# 5. Run standard quality checks
pnpm typecheck
pnpm lint
pnpm test
```
