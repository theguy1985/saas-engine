# ADR 0005: Per-User Active Organization Preference & Server Resolution

- **Status:** Accepted
- **Date:** 2026-12-02
- **Milestone:** 02.4 — Active Organization Context & Organization Switching

---

## Context

Users can belong to multiple organizations with distinct roles (`owner`, `admin`, `member`). Upcoming console workflows and multi-tenant product modules need a persistent active organization context that survives browser reloads and new sign-in sessions, without trusting browser storage or delegating authorization decisions to a UI selection.

We considered three persistence mechanisms:

1. **Client-only cookies / `localStorage`**: Easy to tamper with, does not follow the user across devices/sessions, and leaves SSR routes vulnerable to flash or mismatch unless duplicated server-side.
2. **JWT `app_metadata` / `user_metadata`**: Causes stale session claims after role changes, membership revocation, or switching, and risks blending preference with authorization.
3. **PostgreSQL column `public.profiles.active_organization_id`**: Per-user relational state stored in the database, automatically nullable via `ON DELETE SET NULL`, strictly governed by self-only profile RLS and column-level privileges.

---

## Decision

1. **Relational Preference Column (`public.profiles.active_organization_id`)**:
   - Added nullable `active_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL` to `public.profiles`, indexed via partial index `profiles_active_organization_id_idx`.
   - Granted `UPDATE (active_organization_id)` to `authenticated`, preserving column-level restriction on immutable profile fields (`id`, `created_at`, `updated_at`).
   - Added a `BEFORE INSERT OR UPDATE OF active_organization_id` trigger (`private.validate_active_organization_membership()`, `SECURITY DEFINER`, `SET search_path = ''`) that takes a `FOR SHARE` lock on the target `public.organization_memberships` row and rejects non-member non-null values with `42501`. Because it fires only `OF active_organization_id`, updating `display_name` or `avatar_url` continues to work even if a membership was recently deleted before the next request resolves fallback state.
   - Excluded `active_organization_id` from `public.get_organization_members()` so teammates cannot inspect each other's active workspace preference.

2. **Server-Only Membership-Verified Resolver (`getActiveOrganizationContext`)**:
   - Reads the authenticated identity strictly via trusted Supabase Auth (`supabase.auth.getUser()`), never browser user IDs or JWT metadata.
   - Fetches both `profiles.active_organization_id` and the user's RLS-filtered memberships, resolving through pure deterministic logic (`resolveActiveOrganizationState`).
   - Persists valid fallback selections (e.g., when missing or revoked) or clears stale preferences back to `NULL` when no memberships remain.

3. **Explicit Route Precedence & Navigation-Only Semantics**:
   - Explicit workspace routes such as `/organizations/[slug]` and `/organizations/[slug]/members` continue resolving directly from the URL slug and database RLS.
   - `active_organization_id` represents **navigation and workspace context only** and never grants database permissions or replaces tenant RLS.

---

## Consequences

- Active organization preference persists across reloads, browsers, and sessions without new infrastructure dependencies or custom JWT claims.
- Organization deletion automatically resets affected users' `active_organization_id` to `NULL` via `ON DELETE SET NULL`, avoiding dangling foreign keys.
- Teammate directory queries (`get_organization_members`) continue projecting only organization-scoped display attributes without exposing private user preferences.
