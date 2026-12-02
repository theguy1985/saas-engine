-- =============================================================================
-- Milestone 02.3 — Organization Invitations & Scoped Member Profiles
-- =============================================================================
-- Forward-only migration building on Milestone 02.1:
--   - public.invitation_status enum
--   - public.organization_invitations table with RLS & column-level SELECT grants
--     (excluding token_hash from client SELECT privileges)
--   - public.is_organization_slug_available() RPC
--   - public.get_organization_members() scoped teammate projection RPC
--   - public.create_organization_invitation(), revoke_organization_invitation(),
--     get_organization_invitation_preview(), and accept_organization_invitation() RPCs
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.invitation_status AS ENUM ('pending', 'accepted', 'revoked', 'expired');

-- -----------------------------------------------------------------------------
-- 2. Table, Constraints, Indexes & RLS Activation
-- -----------------------------------------------------------------------------
CREATE TABLE public.organization_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email text NOT NULL,
  role public.organization_role NOT NULL,
  token_hash text NOT NULL,
  status public.invitation_status NOT NULL DEFAULT 'pending',
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_invitations_email_normalized CHECK (
    email = lower(btrim(email))
    AND char_length(email) BETWEEN 3 AND 254
    AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  ),
  CONSTRAINT organization_invitations_role_non_owner CHECK (
    role IN ('admin'::public.organization_role, 'member'::public.organization_role)
  ),
  CONSTRAINT organization_invitations_token_hash_format CHECK (
    token_hash ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT organization_invitations_token_hash_unique UNIQUE (token_hash),
  CONSTRAINT organization_invitations_expiry_after_create CHECK (expires_at > created_at),
  CONSTRAINT organization_invitations_accepted_timestamp CHECK (
    status <> 'accepted'::public.invitation_status OR accepted_at IS NOT NULL
  ),
  CONSTRAINT organization_invitations_revoked_timestamp CHECK (
    status <> 'revoked'::public.invitation_status OR revoked_at IS NOT NULL
  )
);

-- Enforce uniqueness for active pending invitations to the same organization and email.
CREATE UNIQUE INDEX organization_invitations_active_unique_idx
  ON public.organization_invitations (organization_id, email)
  WHERE status = 'pending'::public.invitation_status;

CREATE INDEX organization_invitations_org_created_idx
  ON public.organization_invitations (organization_id, created_at DESC);

ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER organization_invitations_set_updated_at
  BEFORE UPDATE ON public.organization_invitations
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Least-Privilege Grants & RLS Policies
-- -----------------------------------------------------------------------------
-- Column-level SELECT excludes `token_hash` so normal client queries can never
-- read hashed tokens, even for organization owners/admins.
REVOKE ALL ON TABLE public.organization_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  organization_id,
  email,
  role,
  status,
  invited_by,
  expires_at,
  accepted_by,
  accepted_at,
  revoked_by,
  revoked_at,
  created_at,
  updated_at
) ON TABLE public.organization_invitations TO authenticated;

CREATE POLICY organization_invitations_select_authorized
  ON public.organization_invitations
  FOR SELECT
  TO authenticated
  USING (
    private.has_organization_role(
      organization_id,
      ARRAY['owner', 'admin']::public.organization_role[]
    )
  );

-- -----------------------------------------------------------------------------
-- 4. Scoped RPCs for Slug Availability, Member Projection & Invitations
-- -----------------------------------------------------------------------------

-- Checks whether a candidate slug is validly formatted and unused without
-- exposing existing organizations to non-members.
CREATE OR REPLACE FUNCTION public.is_organization_slug_available(candidate_slug text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  normalized_slug text;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  IF candidate_slug IS NULL THEN
    RETURN false;
  END IF;

  normalized_slug := btrim(candidate_slug);
  IF char_length(normalized_slug) NOT BETWEEN 2 AND 63
    OR normalized_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN
    RETURN false;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1
    FROM public.organizations AS o
    WHERE o.slug = normalized_slug
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_organization_slug_available(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_organization_slug_available(text) TO authenticated;

-- Narrowly scoped read-only teammate projection.
-- Preserves strict self-only RLS on public.profiles while allowing verified members
-- of `target_organization_id` to list teammates' display_name, avatar_url, role,
-- and membership creation date without enumerating unrelated users.
CREATE OR REPLACE FUNCTION public.get_organization_members(target_organization_id uuid)
RETURNS TABLE (
  user_id uuid,
  display_name text,
  avatar_url text,
  role public.organization_role,
  joined_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
BEGIN
  IF current_user_id IS NULL OR target_organization_id IS NULL THEN
    RAISE EXCEPTION 'Authentication and organization ID are required'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_memberships AS caller
    WHERE caller.organization_id = target_organization_id
      AND caller.user_id = current_user_id
  ) THEN
    RAISE EXCEPTION 'Not authorized to view members of this organization'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    m.user_id,
    p.display_name,
    p.avatar_url,
    m.role,
    m.created_at AS joined_at
  FROM public.organization_memberships AS m
  LEFT JOIN public.profiles AS p ON p.id = m.user_id
  WHERE m.organization_id = target_organization_id
  ORDER BY
    CASE m.role
      WHEN 'owner'::public.organization_role THEN 0
      WHEN 'admin'::public.organization_role THEN 1
      ELSE 2
    END,
    m.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_organization_members(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_organization_members(uuid) TO authenticated;

-- Creates an organization-scoped invitation after verifying caller role authority.
-- Owners may invite 'admin' or 'member'; admins may invite 'member' only.
-- Invitations can never grant 'owner'.
CREATE OR REPLACE FUNCTION public.create_organization_invitation(
  target_organization_id uuid,
  invitee_email text,
  invitee_role public.organization_role,
  token_hash_input text,
  expires_in_hours integer DEFAULT 168
)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  email text,
  role public.organization_role,
  status public.invitation_status,
  expires_at timestamptz,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  caller_role public.organization_role;
  normalized_email text;
  inserted_row public.organization_invitations;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  IF target_organization_id IS NULL OR invitee_email IS NULL OR token_hash_input IS NULL THEN
    RAISE EXCEPTION 'Organization ID, email, and token hash are required'
      USING ERRCODE = '22023';
  END IF;

  IF expires_in_hours IS NULL OR expires_in_hours < 1 OR expires_in_hours > 720 THEN
    RAISE EXCEPTION 'Invitation expiration must be between 1 and 720 hours'
      USING ERRCODE = '22023';
  END IF;

  IF invitee_role NOT IN ('admin'::public.organization_role, 'member'::public.organization_role) THEN
    RAISE EXCEPTION 'Invitations cannot grant the owner role'
      USING ERRCODE = '42501';
  END IF;

  SELECT m.role INTO caller_role
  FROM public.organization_memberships AS m
  WHERE m.organization_id = target_organization_id
    AND m.user_id = current_user_id;

  IF caller_role IS NULL THEN
    RAISE EXCEPTION 'Not authorized to invite members to this organization'
      USING ERRCODE = '42501';
  END IF;

  IF caller_role = 'member'::public.organization_role THEN
    RAISE EXCEPTION 'Members cannot send organization invitations'
      USING ERRCODE = '42501';
  END IF;

  IF caller_role = 'admin'::public.organization_role
    AND invitee_role <> 'member'::public.organization_role THEN
    RAISE EXCEPTION 'Admins may only invite ordinary members'
      USING ERRCODE = '42501';
  END IF;

  normalized_email := lower(btrim(invitee_email));

  IF EXISTS (
    SELECT 1
    FROM public.organization_memberships AS m
    JOIN auth.users AS u ON u.id = m.user_id
    WHERE m.organization_id = target_organization_id
      AND lower(u.email) = normalized_email
  ) THEN
    RAISE EXCEPTION 'A user with this email is already a member of the organization'
      USING ERRCODE = '23505';
  END IF;

  -- Mark any expired pending invitations for this org+email as expired before checking uniqueness.
  UPDATE public.organization_invitations AS i
  SET status = 'expired'::public.invitation_status
  WHERE i.organization_id = target_organization_id
    AND i.email = normalized_email
    AND i.status = 'pending'::public.invitation_status
    AND i.expires_at <= now();

  INSERT INTO public.organization_invitations (
    organization_id,
    email,
    role,
    token_hash,
    status,
    invited_by,
    expires_at
  )
  VALUES (
    target_organization_id,
    normalized_email,
    invitee_role,
    token_hash_input,
    'pending'::public.invitation_status,
    current_user_id,
    now() + make_interval(hours => expires_in_hours)
  )
  RETURNING * INTO inserted_row;

  RETURN QUERY
  SELECT
    inserted_row.id,
    inserted_row.organization_id,
    inserted_row.email,
    inserted_row.role,
    inserted_row.status,
    inserted_row.expires_at,
    inserted_row.created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization_invitation(
  uuid,
  text,
  public.organization_role,
  text,
  integer
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_organization_invitation(
  uuid,
  text,
  public.organization_role,
  text,
  integer
) TO authenticated;

-- Revokes a pending invitation.
-- Owners may revoke any pending invitation; admins may revoke pending member invitations only.
CREATE OR REPLACE FUNCTION public.revoke_organization_invitation(target_invitation_id uuid)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  email text,
  role public.organization_role,
  status public.invitation_status,
  revoked_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  inv public.organization_invitations;
  caller_role public.organization_role;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO inv
  FROM public.organization_invitations AS i
  WHERE i.id = target_invitation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT m.role INTO caller_role
  FROM public.organization_memberships AS m
  WHERE m.organization_id = inv.organization_id
    AND m.user_id = current_user_id;

  IF caller_role IS NULL OR caller_role = 'member'::public.organization_role THEN
    RAISE EXCEPTION 'Not authorized to revoke invitations for this organization'
      USING ERRCODE = '42501';
  END IF;

  IF caller_role = 'admin'::public.organization_role
    AND inv.role <> 'member'::public.organization_role THEN
    RAISE EXCEPTION 'Admins may only revoke ordinary member invitations'
      USING ERRCODE = '42501';
  END IF;

  IF inv.status <> 'pending'::public.invitation_status THEN
    RAISE EXCEPTION 'Only pending invitations can be revoked'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.organization_invitations AS i
  SET
    status = 'revoked'::public.invitation_status,
    revoked_by = current_user_id,
    revoked_at = now()
  WHERE i.id = inv.id
  RETURNING * INTO inv;

  RETURN QUERY
  SELECT
    inv.id,
    inv.organization_id,
    inv.email,
    inv.role,
    inv.status,
    inv.revoked_at;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_organization_invitation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_organization_invitation(uuid) TO authenticated;

-- Returns invitation metadata only when the authenticated caller's email matches
-- the invitation email. Returns NULL metadata when email_matches = false so arbitrary
-- tokens cannot leak organization names or slugs.
CREATE OR REPLACE FUNCTION public.get_organization_invitation_preview(token_hash_input text)
RETURNS TABLE (
  invitation_id uuid,
  organization_id uuid,
  organization_name text,
  organization_slug text,
  role public.organization_role,
  effective_status public.invitation_status,
  expires_at timestamptz,
  email_matches boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  current_user_email text;
  inv public.organization_invitations;
  org_name text;
  org_slug text;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  IF token_hash_input IS NULL OR token_hash_input !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;

  SELECT lower(u.email) INTO current_user_email
  FROM auth.users AS u
  WHERE u.id = current_user_id;

  SELECT i.* INTO inv
  FROM public.organization_invitations AS i
  WHERE i.token_hash = token_hash_input;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF current_user_email IS NULL OR current_user_email <> inv.email THEN
    RETURN QUERY
    SELECT
      NULL::uuid,
      NULL::uuid,
      NULL::text,
      NULL::text,
      NULL::public.organization_role,
      NULL::public.invitation_status,
      NULL::timestamptz,
      false;
    RETURN;
  END IF;

  SELECT o.name, o.slug INTO org_name, org_slug
  FROM public.organizations AS o
  WHERE o.id = inv.organization_id;

  RETURN QUERY
  SELECT
    inv.id,
    inv.organization_id,
    org_name,
    org_slug,
    inv.role,
    CASE
      WHEN inv.status = 'pending'::public.invitation_status AND inv.expires_at <= now()
        THEN 'expired'::public.invitation_status
      ELSE inv.status
    END,
    inv.expires_at,
    true;
END;
$$;

REVOKE ALL ON FUNCTION public.get_organization_invitation_preview(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_organization_invitation_preview(text) TO authenticated;

-- Atomically validates and accepts a pending invitation for the authenticated user,
-- creating their membership and marking the invitation accepted in one transaction.
CREATE OR REPLACE FUNCTION public.accept_organization_invitation(token_hash_input text)
RETURNS TABLE (
  organization_id uuid,
  organization_slug text,
  role public.organization_role
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  current_user_email text;
  inv public.organization_invitations;
  org_slug text;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  IF token_hash_input IS NULL OR token_hash_input !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid invitation token'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT lower(u.email) INTO current_user_email
  FROM auth.users AS u
  WHERE u.id = current_user_id;

  SELECT i.* INTO inv
  FROM public.organization_invitations AS i
  WHERE i.token_hash = token_hash_input
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found or invalid'
      USING ERRCODE = 'P0001';
  END IF;

  IF inv.status = 'revoked'::public.invitation_status THEN
    RAISE EXCEPTION 'Invitation has been revoked'
      USING ERRCODE = 'P0001';
  END IF;

  IF inv.status = 'accepted'::public.invitation_status THEN
    RAISE EXCEPTION 'Invitation has already been accepted'
      USING ERRCODE = 'P0001';
  END IF;

  IF inv.status = 'expired'::public.invitation_status OR inv.expires_at <= now() THEN
    RAISE EXCEPTION 'Invitation has expired'
      USING ERRCODE = 'P0001';
  END IF;

  IF current_user_email IS NULL OR current_user_email <> inv.email THEN
    RAISE EXCEPTION 'Authenticated email does not match this invitation'
      USING ERRCODE = '42501';
  END IF;

  IF inv.role NOT IN ('admin'::public.organization_role, 'member'::public.organization_role) THEN
    RAISE EXCEPTION 'Invitations cannot grant the owner role'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organization_memberships AS m
    WHERE m.organization_id = inv.organization_id
      AND m.user_id = current_user_id
  ) THEN
    RAISE EXCEPTION 'You are already a member of this organization'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.organization_memberships (organization_id, user_id, role)
  VALUES (inv.organization_id, current_user_id, inv.role);

  UPDATE public.organization_invitations AS i
  SET
    status = 'accepted'::public.invitation_status,
    accepted_by = current_user_id,
    accepted_at = now()
  WHERE i.id = inv.id;

  SELECT o.slug INTO org_slug
  FROM public.organizations AS o
  WHERE o.id = inv.organization_id;

  RETURN QUERY
  SELECT inv.organization_id, org_slug, inv.role;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_organization_invitation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_organization_invitation(text) TO authenticated;
