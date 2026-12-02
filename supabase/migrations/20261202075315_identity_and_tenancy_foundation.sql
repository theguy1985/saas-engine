-- =============================================================================
-- Milestone 02.1 — Identity & Multi-Tenancy Database Foundation
-- =============================================================================
-- Establishes the core database schema, constraints, indexes, triggers,
-- security-definer helpers, and Row-Level Security (RLS) policies for:
--   - public.profiles
--   - public.organizations
--   - public.organization_memberships
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Private Internal Schema (Not Exposed via PostgREST)
-- -----------------------------------------------------------------------------
-- Helper and trigger functions live in `private` so they are never exposed as
-- public RPC endpoints or included in generated client API types.
-- `authenticated` receives USAGE solely to allow RLS policy evaluation of
-- `private.is_organization_member` and `private.has_organization_role`.
CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.organization_role AS ENUM ('owner', 'admin', 'member');

-- -----------------------------------------------------------------------------
-- 3. Tables, Constraints, Indexes & RLS Activation
-- -----------------------------------------------------------------------------

-- Application user profile strictly coupled to auth.users(id).
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Tenant / Organization entity.
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizations_name_not_blank CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT organizations_slug_format CHECK (
    char_length(slug) BETWEEN 2 AND 63
    AND slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
  ),
  CONSTRAINT organizations_slug_unique UNIQUE (slug)
);

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

-- Membership linking a user to an organization with an explicit role.
CREATE TABLE public.organization_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.organization_role NOT NULL DEFAULT 'member',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_memberships_org_user_unique UNIQUE (organization_id, user_id)
);

CREATE INDEX organization_memberships_user_id_idx
  ON public.organization_memberships (user_id);

ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 4. Least-Privilege Table Grants
-- -----------------------------------------------------------------------------
-- Revoke default public/anon/authenticated broad privileges and grant only the
-- exact operations and mutable columns permitted by the domain model.

REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON TABLE public.profiles TO authenticated;

REVOKE ALL ON TABLE public.organizations FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.organizations TO authenticated;
GRANT UPDATE (name, slug) ON TABLE public.organizations TO authenticated;

REVOKE ALL ON TABLE public.organization_memberships FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.organization_memberships TO authenticated;
GRANT UPDATE (role) ON TABLE public.organization_memberships TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. Functions & Triggers
-- -----------------------------------------------------------------------------

-- Shared BEFORE UPDATE trigger to keep updated_at accurate.
CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.set_updated_at() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER organizations_set_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE TRIGGER organization_memberships_set_updated_at
  BEFORE UPDATE ON public.organization_memberships
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- Automatically provision a profile whenever Supabase Auth creates a user.
-- SECURITY DEFINER is required because auth.users inserts run as supabase_auth_admin
-- and normal clients have no INSERT privilege on public.profiles.
-- Only cosmetic display_name/avatar_url metadata is read; roles are never read from JWT/metadata.
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, avatar_url)
  VALUES (
    NEW.id,
    NULLIF(
      btrim(
        COALESCE(
          NEW.raw_user_meta_data ->> 'display_name',
          NEW.raw_user_meta_data ->> 'full_name',
          ''
        )
      ),
      ''
    ),
    NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'avatar_url', '')), '')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_new_user();

-- Checks whether the current authenticated user belongs to the target organization.
-- SECURITY DEFINER is required to avoid infinite RLS recursion when policies on
-- public.organization_memberships and public.organizations inspect memberships.
-- Accepts only target_organization_id and derives identity strictly from auth.uid()
-- so callers cannot probe another user's memberships.
CREATE OR REPLACE FUNCTION private.is_organization_member(target_organization_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
BEGIN
  IF current_user_id IS NULL OR target_organization_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.organization_memberships AS m
    WHERE m.organization_id = target_organization_id
      AND m.user_id = current_user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION private.is_organization_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_organization_member(uuid) TO authenticated;

-- Checks whether the current authenticated user holds one of allowed_roles
-- in the target organization.
-- SECURITY DEFINER is required for the same non-recursive RLS evaluation reason
-- and derives identity strictly from auth.uid().
CREATE OR REPLACE FUNCTION private.has_organization_role(
  target_organization_id uuid,
  allowed_roles public.organization_role[]
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
BEGIN
  IF current_user_id IS NULL
    OR target_organization_id IS NULL
    OR allowed_roles IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.organization_memberships AS m
    WHERE m.organization_id = target_organization_id
      AND m.user_id = current_user_id
      AND m.role = ANY (allowed_roles)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.has_organization_role(uuid, public.organization_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.has_organization_role(uuid, public.organization_role[]) TO authenticated;

-- Enforces immutable membership foreign keys and protects the last owner of an
-- existing organization against accidental demotion or removal (including concurrent
-- transactions via row-level locking on the parent organization).
-- SECURITY DEFINER is required so the invariant holds across all callers without
-- RLS filtering out other owners' rows.
CREATE OR REPLACE FUNCTION private.guard_organization_membership_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Membership organization_id and user_id cannot be modified'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.role = 'owner'::public.organization_role
      AND NEW.role <> 'owner'::public.organization_role THEN
      PERFORM 1
      FROM public.organizations AS o
      WHERE o.id = OLD.organization_id
      FOR UPDATE;

      IF NOT EXISTS (
        SELECT 1
        FROM public.organization_memberships AS m
        WHERE m.organization_id = OLD.organization_id
          AND m.role = 'owner'::public.organization_role
          AND m.id <> OLD.id
      ) THEN
        RAISE EXCEPTION 'Cannot demote the last owner of an organization'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'owner'::public.organization_role THEN
      -- Lock the parent organization row if it still exists.
      -- When the organization itself is being deleted (ON DELETE CASCADE),
      -- the parent row is no longer visible, allowing cascade cleanup to proceed.
      PERFORM 1
      FROM public.organizations AS o
      WHERE o.id = OLD.organization_id
      FOR UPDATE;

      IF FOUND THEN
        IF NOT EXISTS (
          SELECT 1
          FROM public.organization_memberships AS m
          WHERE m.organization_id = OLD.organization_id
            AND m.role = 'owner'::public.organization_role
            AND m.id <> OLD.id
        ) THEN
          RAISE EXCEPTION 'Cannot remove the last owner of an organization'
            USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_organization_membership_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organization_memberships_guard_changes
  BEFORE UPDATE OR DELETE ON public.organization_memberships
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_organization_membership_changes();

-- Atomically creates an organization and assigns the authenticated caller as its
-- initial owner in a single transaction.
-- SECURITY DEFINER is required because direct INSERT on public.organizations and
-- arbitrary self-insertion on public.organization_memberships are disabled to prevent
-- ownerless organizations or membership bypasses.
CREATE OR REPLACE FUNCTION public.create_organization(org_name text, org_slug text)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  created_org public.organizations;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create an organization'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.organizations (name, slug, created_by)
  VALUES (btrim(org_name), btrim(org_slug), current_user_id)
  RETURNING * INTO created_org;

  INSERT INTO public.organization_memberships (organization_id, user_id, role)
  VALUES (created_org.id, current_user_id, 'owner'::public.organization_role);

  RETURN created_org;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_organization(text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. Row-Level Security Policies
-- -----------------------------------------------------------------------------

-- Profiles: strictly self-read and self-update (no direct insert/delete).
CREATE POLICY profiles_select_own
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL AND id = auth.uid());

CREATE POLICY profiles_update_own
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() IS NOT NULL AND id = auth.uid())
  WITH CHECK (auth.uid() IS NOT NULL AND id = auth.uid());

-- Organizations: members read; owners/admins update; owners delete;
-- creation goes exclusively through public.create_organization().
CREATE POLICY organizations_select_members
  ON public.organizations
  FOR SELECT
  TO authenticated
  USING (private.is_organization_member(id));

CREATE POLICY organizations_update_admins_and_owners
  ON public.organizations
  FOR UPDATE
  TO authenticated
  USING (
    private.has_organization_role(
      id,
      ARRAY['owner', 'admin']::public.organization_role[]
    )
  )
  WITH CHECK (
    private.has_organization_role(
      id,
      ARRAY['owner', 'admin']::public.organization_role[]
    )
  );

CREATE POLICY organizations_delete_owners
  ON public.organizations
  FOR DELETE
  TO authenticated
  USING (
    private.has_organization_role(
      id,
      ARRAY['owner']::public.organization_role[]
    )
  );

-- Organization Memberships:
-- - SELECT: any member of the organization.
-- - INSERT: owners can add any role; admins can add 'member' only.
-- - UPDATE: owners only (role changes only; last owner protected by trigger).
-- - DELETE: owners can remove any member (except last owner via trigger);
--           admins can remove 'member' rows; any user can remove their own
--           membership (leave), except last owner via trigger.
CREATE POLICY organization_memberships_select_org_members
  ON public.organization_memberships
  FOR SELECT
  TO authenticated
  USING (private.is_organization_member(organization_id));

CREATE POLICY organization_memberships_insert_authorized
  ON public.organization_memberships
  FOR INSERT
  TO authenticated
  WITH CHECK (
    private.has_organization_role(
      organization_id,
      ARRAY['owner']::public.organization_role[]
    )
    OR (
      role = 'member'::public.organization_role
      AND private.has_organization_role(
        organization_id,
        ARRAY['admin']::public.organization_role[]
      )
    )
  );

CREATE POLICY organization_memberships_update_owners
  ON public.organization_memberships
  FOR UPDATE
  TO authenticated
  USING (
    private.has_organization_role(
      organization_id,
      ARRAY['owner']::public.organization_role[]
    )
  )
  WITH CHECK (
    private.has_organization_role(
      organization_id,
      ARRAY['owner']::public.organization_role[]
    )
  );

CREATE POLICY organization_memberships_delete_authorized
  ON public.organization_memberships
  FOR DELETE
  TO authenticated
  USING (
    private.has_organization_role(
      organization_id,
      ARRAY['owner']::public.organization_role[]
    )
    OR (
      role = 'member'::public.organization_role
      AND private.has_organization_role(
        organization_id,
        ARRAY['admin']::public.organization_role[]
      )
    )
    OR (
      auth.uid() IS NOT NULL
      AND user_id = auth.uid()
    )
  );
