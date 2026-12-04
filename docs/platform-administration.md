# Platform Administration & Product Operations

[← Back to Documentation Catalogue](README.md)

This guide documents **Milestone 03.4** — internal platform administration for managing the commercial product catalog (`public.platform_products`), customer organization product access (`public.organization_product_access`), internal operator lifecycle (`public.platform_administrators`), and append-only audit history (`public.platform_admin_audit_events`).

> **Scope Note:** Milestone 03.4 establishes internal platform operations without billing plans, subscriptions, invoices, usage metering, dynamic plugin loading, or generic customer-data RLS bypasses.

---

## 1. Platform Administrator Identity Model

Internal platform administrators are completely separate from customer organization roles (`owner`, `admin`, `member`):

- Being a customer organization `owner` never grants platform administration privileges.
- Platform administrator access lives in PostgreSQL (`public.platform_administrators`), linked 1:1 to `auth.users(id)` (`ON DELETE CASCADE`) with explicit role and status enums:
  - **`public.platform_admin_role`**: `'super_admin' | 'operator'`
  - **`public.platform_admin_status`**: `'active' | 'revoked'`
- Authorization is read from `public.platform_administrators` through the caller's authenticated Supabase session (`auth.getUser()` + RLS self-read) via [`getPlatformAdminContext()`](../apps/console/src/lib/platform/contracts.server.ts), never from mutable JWT metadata, client state, or the bootstrap allowlist alone.

---

## 2. `PLATFORM_ADMIN_EMAIL_ALLOWLIST` Format & Security Hygiene

Bootstrap eligibility is gated server-side via [`parsePlatformAdminEnv()`](../apps/console/src/lib/env.server.ts):

- **Format**: Comma-separated list of email addresses (for example `PLATFORM_ADMIN_EMAIL_ALLOWLIST=ops@company.com,founder@company.com`).
- **Normalization**: Trimmed, lowercased, and deduplicated safely during validation. Empty or unset values parse cleanly as `{ emailAllowlist: [], hasAllowlist: false }` with bootstrap disabled.
- **Invalid Configuration**: Malformed email entries throw `EnvValidationError("server", ...)` without echoing any allowlist email addresses.
- **Boundary Isolation**: `PLATFORM_ADMIN_EMAIL_ALLOWLIST` is strictly `server-only`, omitted from client bundles (`apps/console/src/lib/env.ts` and client components), never returned to browsers, and never logged in errors or audit metadata.

---

## 3. Controlled Bootstrap Workflow

Once an initial operator signs up and confirms their email address in Supabase Auth:

### Option A — Authenticated Web Bootstrap (`/platform-admin/bootstrap`)

1. Set `PLATFORM_ADMIN_EMAIL_ALLOWLIST` in the server runtime environment and sign in as the verified allowlisted account.
2. Visit `/platform-admin/bootstrap`. Server code evaluates `evaluateBootstrapEligibility()`:
   - Authenticated Supabase Auth session (`auth.getUser()`).
   - Confirmed email (`email_confirmed_at IS NOT NULL`).
   - Exact normalized match in `PLATFORM_ADMIN_EMAIL_ALLOWLIST`.
   - No existing `'revoked'` record in `public.platform_administrators`.
3. Submitting the form calls `bootstrapPlatformAdminAction` -> server-only PostgreSQL transaction invoking `private.bootstrap_platform_administrator(user_id)`.
4. First-time bootstrap provisions `role = 'super_admin'`, `status = 'active'` and records an `'admin.bootstrapped'` audit event. Re-running bootstrap while `'active'` is safely idempotent; `'revoked'` accounts are rejected and cannot self-reactivate via allowlist bootstrap.

### Option B — Headless CLI Bootstrap (`scripts/bootstrap-platform-admin.mjs`)

For automated environments or initial setup without interactive UI:

```bash
pnpm platform:bootstrap-admin -- --email operator@example.com
```

The CLI validates `PLATFORM_ADMIN_EMAIL_ALLOWLIST` and `DATABASE_URL`, verifies the user exists in `auth.users` with a confirmed email matching the allowlist, executes `private.bootstrap_platform_administrator(id)`, and exits cleanly without printing sensitive credentials.

---

## 4. Platform Admin Role Matrix & Permissions

| Capability                                                       | `super_admin`                      | `operator`       | Org `owner` / `admin` / `member` |
| ---------------------------------------------------------------- | ---------------------------------- | ---------------- | -------------------------------- |
| Access `/platform-admin` routes & overview                       | Yes                                | Yes              | **No** (`403` / denied state)    |
| Inspect catalog products & registry consistency diagnostics      | Yes                                | Yes              | **No**                           |
| Publish / update / retire catalog products (`platform_products`) | Yes                                | **No** (`42501`) | **No**                           |
| Search org identities (name/slug/created) & view access status   | Yes                                | Yes              | **No**                           |
| Enable / suspend / revoke org commercial product access          | Yes                                | Yes              | **No**                           |
| List, grant, change role, revoke, or reactivate platform admins  | Yes                                | **No** (`42501`) | **No**                           |
| Inspect append-only `platform_admin_audit_events`                | Yes                                | Yes              | **No**                           |
| Read customer tenant projects, workspace content, or profiles    | **No** (unless own org membership) | **No**           | Own org via RLS                  |

---

## 5. Narrow Scoped Privileged RPC Boundary & Trade-offs

Rather than creating a blanket `SUPABASE_SERVICE_ROLE_KEY` super-client inside Server Actions (which risks accidental tenant-data exposure), all operational reads and writes cross PostgreSQL through **narrow, explicit `SECURITY DEFINER` RPCs** in [`supabase/migrations/20261202190000_platform_administration.sql`](../supabase/migrations/20261202190000_platform_administration.sql):

- `public.admin_list_platform_products()` (`super_admin` or `operator`)
- `public.admin_list_organizations(search_query)` (`super_admin` or `operator` — returns `id`, `name`, `slug`, `created_at` only; never returns organization member rosters, invitations, or project records)
- `public.admin_list_organization_product_access(target_organization_id)` (`super_admin` or `operator`)
- `public.admin_save_platform_product(...)` (`super_admin` only)
- `public.admin_set_organization_product_access(...)` (`super_admin` or `operator`)
- `public.admin_list_administrators()` (`super_admin` only)
- `public.admin_grant_platform_administrator(target_email, target_role)` (`super_admin` only)
- `public.admin_manage_platform_administrator(target_admin_id, operation, next_role)` (`super_admin` only)
- `public.admin_get_product_access_summary()` (`super_admin` or `operator` — aggregate status counts per `product_id` only; zero tenant identities)
- `public.admin_list_audit_actors()` (`super_admin` or `operator` — read-only actor labels for audit filtering)

Every RPC verifies `auth.uid()` + `private.is_active_platform_admin(...)`, revokes `anon` execution, locks `SET search_path = ''`, enforces business invariants (`last-active super_admin` protection via `private.guard_platform_administrator_changes()`, published-only commercial enablement, internal module protection), and writes an audit record inside the same SQL transaction.

Direct `INSERT`, `UPDATE`, and `DELETE` grants on `platform_administrators`, `platform_products`, `organization_product_access`, and `platform_admin_audit_events` remain revoked for `anon` and `authenticated`.

---

## 6. Append-Only Audit Trail & Future Expansion

`public.platform_admin_audit_events` captures:

- Successful operations (`admin.bootstrapped`, `catalog.product_created`, `catalog.product_updated`, `catalog.product_published`, `catalog.product_retired`, `org_access.enabled`, `org_access.suspended`, `org_access.revoked`, `admin.granted`, `admin.role_updated`, `admin.revoked`, `admin.reactivated`).
- Denied server-side authorization or bootstrap attempts recorded out-of-band via `private.record_platform_audit_event(...)` (so rolled-back authorization failures still leave a forensic audit trace without logging secrets or allowlists).

### Immutability & Retention

- A `BEFORE UPDATE OR DELETE` trigger (`platform_admin_audit_events_immutable`) rejects all client or SQL updates/deletes with `42501`.
- Metadata is validated as a bounded JSON object (`<= 4096` bytes, scalar values only) rejecting secret/credential/token/PII keys at write time and additionally redacted on read by [`sanitizeAuditMetadata()`](../apps/console/src/lib/platform/admin-permissions.ts).
- `/platform-admin/audit` provides bounded pagination (`<= 50` rows), parameterized actor/action/target/date filters, and an inspectable detail view; see [Platform Operations & Readiness Guide](platform-operations.md).
- Future milestones may add partitioned retention policies or customer organization-level audit logs in separate tables without modifying this platform audit guarantee.

---

## 7. Emergency Recovery Procedure

If the only active `super_admin` loses access to their identity provider account or credentials (and PostgreSQL triggers prevent removing the last `super_admin` through normal RPCs):

1. Recover or rotate credentials/email access on the Supabase Auth user first when possible, since that preserves user history without altering database privilege rows.
2. Otherwise, an operator with direct infrastructure `DATABASE_URL` / SQL Console access runs:
   - Verify or provision the replacement operator's `auth.users` account (`email_confirmed_at IS NOT NULL`) and add their email to `PLATFORM_ADMIN_EMAIL_ALLOWLIST` if using bootstrap.
   - Run `pnpm platform:bootstrap-admin -- --email recovery-admin@company.com` (or `SELECT * FROM private.bootstrap_platform_administrator('<replacement-user-uuid>')`) to create the second active `super_admin`.
   - Use `/platform-admin/administrators` as the replacement `super_admin` to revoke the lost administrator account cleanly (last-`super_admin` protection now passes because an active replacement exists, and full audit history is preserved).

---

## 8. Production Deployment Requirements

- Keep `PLATFORM_ADMIN_EMAIL_ALLOWLIST` unset or strictly limited to verified founder/SRE corporate addresses; remove stale addresses after initial setup since ongoing administration uses database-backed roles.
- Keep `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` exclusively in server runtime secrets—never expose them with `NEXT_PUBLIC_`.
- Ensure Supabase Auth email confirmation is enforced in production (`email_confirmed_at IS NOT NULL` is mandatory for bootstrap and administrator grants).
- Monitor CI `db-security` checks (`pnpm --filter @saas-engine/console test:db`) on every schema or RPC change.
