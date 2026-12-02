# Organizations, Memberships & Invitations

[← Back to Documentation Catalogue](README.md)

This guide documents the **Milestones 02.3 & 02.4** organization, membership, active organization context, scoped teammate profile projection, and invitation workflows in `apps/console` (`@saas-engine/console`), backed by PostgreSQL Row-Level Security (RLS).

> **Scope Note:** Organization creation, listing, details/settings, member role management, invitations, scoped teammate profile display, voluntary leave/deletion, and persistent active-organization selection & switching are implemented. Billing, usage metering, and product-scoped modules belong to upcoming milestones.

---

## 1. Organization Architecture

Organization and invitation logic is separated from UI components under `apps/console/src/lib/organizations/` and `apps/console/src/lib/email/`:

| Layer                      | Location                                                                                 | Responsibility                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Schemas & Slug Helpers     | [`schemas.ts`](../apps/console/src/lib/organizations/schemas.ts)                         | Zod validation, slug generation (`generateOrganizationSlug`), active-org selection schema, and confirmations.     |
| Active Org Resolution      | [`active-organization.ts`](../apps/console/src/lib/organizations/active-organization.ts) | Pure deterministic state resolution (`resolveActiveOrganizationState`) for preferred, fallback, and empty states. |
| Role & Status Helpers      | [`roles.ts`](../apps/console/src/lib/organizations/roles.ts)                             | UI/domain capability helpers (`canInviteMembers`, `canManageMemberRoles`, `computeEffectiveInvitationStatus`).    |
| Invitation Token Crypto    | [`tokens.ts`](../apps/console/src/lib/organizations/tokens.ts)                           | `server-only` 256-bit CSPRNG token generation and SHA-256 hashing.                                                |
| Error Mapping              | [`errors.ts`](../apps/console/src/lib/organizations/errors.ts)                           | Maps PostgreSQL/PostgREST codes (`23505`, `23514`, `42501`, `P0001`) to safe messages.                            |
| Server Queries             | [`server.ts`](../apps/console/src/lib/organizations/server.ts)                           | RLS-scoped reads, `getActiveOrganizationContext`, member directory, invitations, and previews.                    |
| Server Actions             | [`actions.ts`](../apps/console/src/lib/organizations/actions.ts)                         | Mutations for create, update, delete, active-org switching, invite, revoke, accept, role change, remove, leave.   |
| Slug Availability Endpoint | [`route.ts`](../apps/console/src/app/api/organizations/slug-availability/route.ts)       | Authenticated `GET /api/organizations/slug-availability` backed by `is_organization_slug_available`.              |
| Isolated Email Transport   | [`invitations.ts`](../apps/console/src/lib/email/invitations.ts)                         | `server-only` delivery over production SMTP or local Supabase Mailpit (no service-role key).                      |

### Authoritative Organization Creation

- `/organizations/new` uses `createOrganizationAction`, which calls `supabase.rpc("create_organization", { org_name, org_slug })`.
- Direct client `INSERT` into `public.organizations` remains disabled at both the PostgreSQL privilege and RLS layers.
- Upon creation, the user is redirected to `/organizations/<slug>`.

---

## 2. Membership & Role Model

PostgreSQL enforces the three-tier `public.organization_role` model (`owner`, `admin`, `member`) alongside `guard_organization_membership_changes` last-owner protection:

| Capability                           | `owner`                     | `admin`                           | `member`          |
| ------------------------------------ | --------------------------- | --------------------------------- | ----------------- |
| View organization & members          | Yes                         | Yes                               | Yes               |
| Update organization `name` / `slug`  | Yes                         | Yes                               | No                |
| Delete organization                  | Yes                         | No                                | No                |
| Invite new members                   | `admin` or `member`         | `member` only                     | No                |
| View & revoke pending invitations    | Any pending invitation      | Pending `member` invitations only | No                |
| Promote `member` ↔ `admin` / `owner` | Yes (last owner protected)  | No                                | No                |
| Remove members                       | Any non-last-owner member   | `member` rows only                | Self only (leave) |
| Leave organization                   | Yes (blocked if last owner) | Yes                               | Yes               |

Frontend controls hide unauthorized actions for clarity, while PostgreSQL RLS policies, column-level grants, and triggers remain the final enforcement authority.

---

## 3. Scoped Teammate Profile Projection

`public.profiles` RLS strictly permits self-read (`id = auth.uid()`). To display teammate names and avatars on `/organizations/[slug]/members` without weakening `public.profiles` or allowing unrelated user enumeration:

- `public.get_organization_members(target_organization_id uuid)` (`STABLE SECURITY DEFINER`, `SET search_path = ''`) verifies that `auth.uid()` is a member of `target_organization_id` (failing closed with `42501` otherwise).
- Returns **only** `user_id`, `display_name`, `avatar_url`, `role`, and `joined_at` (`organization_memberships.created_at`) for members of that organization.

---

## 4. Invitation Lifecycle & Security

1. **Creation (`create_organization_invitation` RPC)**:
   - Server Action generates a 256-bit CSPRNG token (`rawToken`) and stores only its SHA-256 hex digest (`token_hash`) in `public.organization_invitations`.
   - Emails are normalized (`lower(btrim(email))`). Invitations can never grant `'owner'`.
   - Enforces uniqueness per `(organization_id, email)` while `status = 'pending'`; stale expired rows are transitioned to `'expired'` before inserting a fresh invitation.
   - Column-level `GRANT SELECT` on `public.organization_invitations` excludes `token_hash` so normal client queries (`SELECT *` or `SELECT token_hash`) cannot read token hashes.
2. **Preview (`get_organization_invitation_preview` RPC)**:
   - On `/invitations/accept?token=<rawToken>`, unauthenticated callers see only a generic sign-in / sign-up prompt preserving the return URL (no organization details leaked).
   - Authenticated callers receive organization details only when their verified `auth.users.email` matches the invitation's normalized email (`email_matches = true`).
3. **Atomic Acceptance (`accept_organization_invitation` RPC)**:
   - Locks the invitation row `FOR UPDATE`, rejects `revoked`, `accepted`, or `expired` (`expires_at <= now()`) states, verifies `auth.users.email` matches `inv.email`, rejects duplicate memberships, and atomically inserts the `organization_memberships` row and marks the invitation `accepted` in one transaction.
4. **Revocation (`revoke_organization_invitation` RPC)**:
   - Owners can revoke any pending invitation; admins can revoke pending `member` invitations only.

---

## 5. Email Delivery Configuration

Email delivery (`sendOrganizationInvitationEmail`) is decoupled from PostgreSQL invitation authorization and never uses `SUPABASE_SERVICE_ROLE_KEY`.

- **Local Development & CI (`Mailpit`)**: When `SMTP_HOST` is unset in non-production environments, invitation emails are delivered to Supabase's local Mailpit HTTP API (`MAILPIT_URL`, default `http://127.0.0.1:54324`). Open `http://127.0.0.1:54324` to inspect invitation links locally.
- **Production SMTP**: Configure the server-only variables in [Environment & Configuration](environment.md):
  - `EMAIL_FROM` (required when `SMTP_HOST` is set, e.g., `SaaS Engine <noreply@yourdomain.com>`)
  - `SMTP_HOST` (SMTP relay hostname)
  - `SMTP_PORT` (`587` for STARTTLS, `465` for implicit TLS)
  - `SMTP_SECURE` (optional `"true"` | `"false"`, defaults to `true` on port `465`)
  - `SMTP_USER` and `SMTP_PASS` (must be paired when authenticating)

---

## 6. Active Organization Context & Switching

Each user has a nullable `public.profiles.active_organization_id` preference (`ON DELETE SET NULL`):

- **Preference vs. Authorization**: `active_organization_id` is a navigation and workspace context preference only. It is never stored in JWT metadata, never replaces PostgreSQL RLS, and explicit routes such as `/organizations/[slug]` continue to resolve strictly from URL parameters + database RLS.
- **Database Integrity**: Column-level `UPDATE` on `public.profiles` permits updating `active_organization_id`, while `private.validate_active_organization_membership()` rejects non-member selections with `42501` under a `FOR SHARE` lock on `public.organization_memberships`.
- **Server Resolution (`getActiveOrganizationContext`)**: Resolves authenticated identity via `supabase.auth.getUser()`, reads `profiles.active_organization_id` alongside RLS-filtered memberships, persists valid fallback selections when the stored preference is missing or stale (or resets to `NULL` when empty), and caches per request via React `cache()`.
- **UI Switching (`OrganizationSwitcher`)**: Rendered in `ConsoleShell` for authenticated users and wired to `selectActiveOrganizationAction`, showing optimistic disabled states during submission, reverting cleanly with an inline error alert on failure, and persisting across reloads and new sign-in sessions. Creating a new organization sets it as active; accepting an invitation preserves any existing active organization. Switching organizations triggers a server refresh that updates organization-scoped module views such as `/projects` — see [Projects & Organization-Scoped Resources](projects.md).

---

## 7. Running Organization & Invitation Tests

```bash
# Unit tests (schemas, slug helper, role helpers, token hashing, expiry, error mapping, email env)
pnpm test

# Real PostgreSQL + Supabase Auth + Mailpit database & RLS integration tests
pnpm test:db

# Playwright E2E tests (organization creation, Mailpit invite flow, acceptance, role updates, removal)
pnpm test:e2e
```
