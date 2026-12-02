# ADR 0003: Identity & Multi-Tenancy Database Foundation

- **Status**: Accepted
- **Date**: 2026-12-02

## Context

Milestone 02.1 establishes the PostgreSQL schema, triggers, functions, and Row-Level Security (RLS) policies for `profiles`, `organizations`, and `organization_memberships`. Several security and correctness challenges had to be resolved at the database layer before implementing authentication UI or application workflows:

1. RLS policies on `organization_memberships` and `organizations` cannot directly query `organization_memberships` without triggering PostgreSQL infinite policy recursion (`42P17`).
2. Allowing clients to `INSERT` directly into `public.organizations` creates a chicken-and-egg gap where an organization can be created without an `owner` membership (or fail `INSERT ... RETURNING *` visibility before membership exists).
3. Concurrent transactions attempting to remove or demote different `owner` rows simultaneously can race to leave an organization with zero owners unless serialized.
4. Default Supabase `public` schema grants allow broad table/column access and expose all `public` functions via PostgREST.

## Decisions

1. **Non-Exposed `private` Schema for Internal Functions**:
   - Place RLS helpers (`is_organization_member`, `has_organization_role`) and trigger functions (`handle_new_user`, `set_updated_at`, `guard_organization_membership_changes`) in a dedicated `private` schema not listed in `supabase/config.toml` `[api].schemas`.
   - RLS helper functions are `STABLE SECURITY DEFINER` with `SET search_path = ''`, accept only `target_organization_id` (deriving user identity exclusively from `auth.uid()`), and cannot be used to probe other users' memberships.
2. **Atomic Organization Creation RPC (`public.create_organization`)**:
   - Revoke direct `INSERT` privileges on `public.organizations` from `anon` and `authenticated` and provide no `INSERT` RLS policy.
   - Expose `public.create_organization(org_name, org_slug)` (`SECURITY DEFINER`, `SET search_path = ''`, `EXECUTE` granted strictly to `authenticated`) to insert the organization and initial `owner` membership atomically in one transaction.
3. **Explicit Role Enum & Serialized Last-Owner Protection**:
   - Model roles with `public.organization_role` (`'owner'`, `'admin'`, `'member'`) so PostgreSQL enforces valid values and `pnpm supabase:types` emits strict union types.
   - Enforce last-owner protection in a `BEFORE UPDATE OR DELETE` trigger (`private.guard_organization_membership_changes`) that locks the parent `public.organizations` row `FOR UPDATE` before checking remaining owners, while permitting cascade deletions when the organization itself is deleted.
4. **Column-Level Least-Privilege Grants**:
   - Pair RLS policies with explicit `REVOKE ALL` and column-scoped `GRANT UPDATE (...)` statements so immutable columns (`profiles.id`, `organizations.created_by`, `organization_memberships.organization_id`, `organization_memberships.user_id`) cannot be modified by `authenticated` clients.

## Consequences

- Cross-tenant isolation, role escalation prevention, and last-owner invariants hold in PostgreSQL regardless of client or API surface.
- Internal helper functions do not clutter PostgREST endpoints or generated `database.types.ts`.
- Organization creation flows in Milestone 02.2+ will invoke `supabase.rpc("create_organization", ...)` rather than raw table inserts.
