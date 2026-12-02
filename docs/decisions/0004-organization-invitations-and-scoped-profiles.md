# ADR 0004: Organization Invitations, Token Hashing & Scoped Member Profiles

- **Status**: Accepted
- **Date**: 2026-12-02

## Context

Milestone 02.3 introduces organization creation/management UI, member role management, teammate member lists, and organization invitations. Several security boundaries had to be preserved while implementing these workflows:

1. `public.profiles` RLS strictly permits self-read only (`id = auth.uid()`); relaxing table-wide `SELECT` policies to allow reading co-members would risk leaking unrelated users or future profile columns.
2. Invitation acceptance must support both brand-new users and existing users (who may already belong to other organizations), must never expose raw tokens or token hashes in PostgreSQL client queries, and must bind acceptance strictly to the verified `auth.users.email`.
3. `supabase.auth.admin.inviteUserByEmail()` requires `SUPABASE_SERVICE_ROLE_KEY` and fails for users who already have an account.

## Decisions

1. **Dedicated `public.organization_invitations` Table with Column-Level `token_hash` Exclusion**:
   - Store only the SHA-256 hex digest (`token_hash`) of a 256-bit CSPRNG token generated server-side, never the raw token.
   - Omit `token_hash` from `GRANT SELECT (...) ON TABLE public.organization_invitations TO authenticated` and revoke direct `INSERT`/`UPDATE`/`DELETE` privileges, routing creation, preview, revocation, and atomic acceptance through `SECURITY DEFINER` RPCs (`SET search_path = ''`).
2. **Narrowly Scoped `public.get_organization_members` RPC for Teammate Profiles**:
   - Keep `public.profiles` RLS strictly self-only and expose teammate display metadata (`user_id`, `display_name`, `avatar_url`, `role`, `joined_at`) exclusively via `public.get_organization_members(target_organization_id)` after verifying caller membership.
3. **Decoupled `server-only` Email Delivery (Mailpit + Production SMTP)**:
   - Keep email transport separate from PostgreSQL invitation authorization (`apps/console/src/lib/email/invitations.ts`), delivering via local Mailpit HTTP API in development/CI and validated server-only `SMTP_*` configuration in production without using `SUPABASE_SERVICE_ROLE_KEY`.

## Consequences

- `public.profiles` remains private to each user while organization member lists work cleanly.
- Invitations work uniformly for both new and existing users, cannot be replayed or accepted by mismatched emails, and never expose `token_hash` to clients.
- `SUPABASE_SERVICE_ROLE_KEY` remains unused across all user-facing organization, membership, and invitation flows.
