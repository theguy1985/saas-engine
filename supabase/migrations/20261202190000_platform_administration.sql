-- =============================================================================
-- Milestone 03.4 — Platform Administration, Bootstrap & Audit Trail
-- =============================================================================
-- Forward-only migration establishing:
--   - public.platform_admin_role enum ('super_admin', 'operator')
--   - public.platform_admin_status enum ('active', 'revoked')
--   - public.platform_administrators table with strict self-or-super-admin RLS
--     and zero direct client write privileges
--   - public.platform_admin_audit_events append-only audit log
--   - Narrow SECURITY DEFINER RPCs for transactional catalog, organization
--     product access, and administrator lifecycle operations
--   - Private bootstrap helper restricted from anon/authenticated callers
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.platform_admin_role AS ENUM ('super_admin', 'operator');
CREATE TYPE public.platform_admin_status AS ENUM ('active', 'revoked');

-- -----------------------------------------------------------------------------
-- 2. Platform Administrators Table & RLS
-- -----------------------------------------------------------------------------
CREATE TABLE public.platform_administrators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.platform_admin_role NOT NULL,
  status public.platform_admin_status NOT NULL DEFAULT 'active'::public.platform_admin_status,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT platform_administrators_user_id_unique UNIQUE (user_id),
  CONSTRAINT platform_administrators_revoked_timestamp CHECK (
    status <> 'revoked'::public.platform_admin_status OR revoked_at IS NOT NULL
  )
);

CREATE INDEX platform_administrators_status_role_idx
  ON public.platform_administrators (status, role, user_id);

ALTER TABLE public.platform_administrators ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_administrators FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_administrators TO authenticated;

CREATE TRIGGER platform_administrators_set_updated_at
  BEFORE UPDATE ON public.platform_administrators
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- Helper verifying whether auth.uid() is an active platform administrator
-- holding one of allowed_roles. Never consults JWT metadata or org roles.
CREATE OR REPLACE FUNCTION private.is_active_platform_admin(
  allowed_roles public.platform_admin_role[]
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
  IF current_user_id IS NULL OR allowed_roles IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.platform_administrators AS a
    WHERE a.user_id = current_user_id
      AND a.status = 'active'::public.platform_admin_status
      AND a.role = ANY (allowed_roles)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.is_active_platform_admin(public.platform_admin_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_active_platform_admin(public.platform_admin_role[]) TO authenticated;

-- Enforces immutable user_id linkage and protects the last active super_admin
-- from being demoted or revoked cleanly under concurrency.
CREATE OR REPLACE FUNCTION private.guard_platform_administrator_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Platform administrator user_id cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'active'::public.platform_admin_status
    AND OLD.role = 'super_admin'::public.platform_admin_role
    AND (
      NEW.status <> 'active'::public.platform_admin_status
      OR NEW.role <> 'super_admin'::public.platform_admin_role
    ) THEN
    PERFORM 1
    FROM public.platform_administrators AS a
    WHERE a.status = 'active'::public.platform_admin_status
      AND a.role = 'super_admin'::public.platform_admin_role
    FOR UPDATE;

    IF NOT EXISTS (
      SELECT 1
      FROM public.platform_administrators AS a
      WHERE a.status = 'active'::public.platform_admin_status
        AND a.role = 'super_admin'::public.platform_admin_role
        AND a.id <> OLD.id
    ) THEN
      RAISE EXCEPTION 'Platform must retain at least one active super_admin'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_platform_administrator_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER platform_administrators_guard_changes
  BEFORE UPDATE ON public.platform_administrators
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_platform_administrator_changes();

CREATE POLICY platform_administrators_select_self_or_super_admin
  ON public.platform_administrators
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      user_id = auth.uid()
      OR private.is_active_platform_admin(ARRAY['super_admin']::public.platform_admin_role[])
    )
  );

-- -----------------------------------------------------------------------------
-- 3. Platform Administrative Audit Trail (Append-Only)
-- -----------------------------------------------------------------------------
CREATE TABLE public.platform_admin_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_admin_audit_action_valid CHECK (
    char_length(btrim(action)) BETWEEN 2 AND 100
  ),
  CONSTRAINT platform_admin_audit_target_type_valid CHECK (
    char_length(btrim(target_type)) BETWEEN 2 AND 64
  ),
  CONSTRAINT platform_admin_audit_target_id_valid CHECK (
    char_length(btrim(target_id)) BETWEEN 1 AND 128
  ),
  CONSTRAINT platform_admin_audit_metadata_object CHECK (
    jsonb_typeof(metadata) = 'object'
    AND pg_column_size(metadata) <= 4096
  )
);

CREATE INDEX platform_admin_audit_events_created_idx
  ON public.platform_admin_audit_events (created_at DESC, id DESC);

CREATE INDEX platform_admin_audit_events_target_idx
  ON public.platform_admin_audit_events (target_type, target_id, created_at DESC);

ALTER TABLE public.platform_admin_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_admin_audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_admin_audit_events TO authenticated;

-- Enforce append-only semantics even against privileged database edits.
CREATE OR REPLACE FUNCTION private.block_platform_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Platform admin audit events are append-only and cannot be modified or deleted'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION private.block_platform_audit_mutation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER platform_admin_audit_events_immutable
  BEFORE UPDATE OR DELETE ON public.platform_admin_audit_events
  FOR EACH ROW
  EXECUTE FUNCTION private.block_platform_audit_mutation();

CREATE POLICY platform_admin_audit_select_active_admin
  ON public.platform_admin_audit_events
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND private.is_active_platform_admin(
      ARRAY['super_admin', 'operator']::public.platform_admin_role[]
    )
  );

-- Internal helper used by security-definer admin RPCs and server bootstrap.
CREATE OR REPLACE FUNCTION private.record_platform_audit_event(
  p_actor_user_id uuid,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.platform_admin_audit_events (
    actor_user_id,
    action,
    target_type,
    target_id,
    metadata
  )
  VALUES (
    p_actor_user_id,
    btrim(p_action),
    btrim(p_target_type),
    btrim(p_target_id),
    COALESCE(p_metadata, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.record_platform_audit_event(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. Private Bootstrap Function (Never Exposed to anon/authenticated)
-- -----------------------------------------------------------------------------
-- Invoked solely by server-only bootstrap code after verifying auth.getUser(),
-- email confirmation, and PLATFORM_ADMIN_EMAIL_ALLOWLIST eligibility.
CREATE OR REPLACE FUNCTION private.bootstrap_platform_administrator(target_user_id uuid)
RETURNS TABLE (
  outcome text,
  administrator_id uuid,
  user_id uuid,
  role public.platform_admin_role,
  status public.platform_admin_status
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  existing_admin public.platform_administrators;
  inserted_admin public.platform_administrators;
BEGIN
  IF target_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user_id is required for administrator bootstrap'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO existing_admin
  FROM public.platform_administrators AS a
  WHERE a.user_id = target_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_admin.status = 'revoked'::public.platform_admin_status THEN
      PERFORM private.record_platform_audit_event(
        target_user_id,
        'admin.bootstrap_rejected_revoked',
        'platform_administrator',
        existing_admin.id::text,
        jsonb_build_object('reason', 'revoked_record_exists')
      );
      RAISE EXCEPTION 'Revoked administrator records cannot be reactivated via bootstrap'
        USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT
      'already_active'::text,
      existing_admin.id,
      existing_admin.user_id,
      existing_admin.role,
      existing_admin.status;
    RETURN;
  END IF;

  INSERT INTO public.platform_administrators (
    user_id,
    role,
    status,
    created_by
  )
  VALUES (
    target_user_id,
    'super_admin'::public.platform_admin_role,
    'active'::public.platform_admin_status,
    target_user_id
  )
  RETURNING * INTO inserted_admin;

  PERFORM private.record_platform_audit_event(
    target_user_id,
    'admin.bootstrapped',
    'platform_administrator',
    inserted_admin.id::text,
    jsonb_build_object('role', inserted_admin.role::text)
  );

  RETURN QUERY
  SELECT
    'created'::text,
    inserted_admin.id,
    inserted_admin.user_id,
    inserted_admin.role,
    inserted_admin.status;
END;
$$;

REVOKE ALL ON FUNCTION private.bootstrap_platform_administrator(uuid) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Narrow Scoped Platform Admin RPCs (Authenticated + Role Verified in DB)
-- -----------------------------------------------------------------------------

-- Lists all platform catalog rows (draft, published, retired) for active admins.
CREATE OR REPLACE FUNCTION public.admin_list_platform_products()
RETURNS SETOF public.platform_products
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_active_platform_admin(
    ARRAY['super_admin', 'operator']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'Active platform administrator role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT *
  FROM public.platform_products AS p
  ORDER BY p.name ASC, p.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_platform_products() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_platform_products() TO authenticated;

-- Lists minimal organization identity fields without exposing member lists or tenant data.
CREATE OR REPLACE FUNCTION public.admin_list_organizations(search_query text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  name text,
  slug text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  normalized_query text := NULLIF(lower(btrim(COALESCE(search_query, ''))), '');
BEGIN
  IF NOT private.is_active_platform_admin(
    ARRAY['super_admin', 'operator']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'Active platform administrator role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT o.id, o.name, o.slug, o.created_at
  FROM public.organizations AS o
  WHERE (
    normalized_query IS NULL
    OR lower(o.name) LIKE '%' || normalized_query || '%'
    OR lower(o.slug) LIKE '%' || normalized_query || '%'
  )
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_organizations(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_organizations(text) TO authenticated;

-- Lists organization product access rows joined with catalog product summary for active admins.
CREATE OR REPLACE FUNCTION public.admin_list_organization_product_access(
  target_organization_id uuid
)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  product_id uuid,
  module_id text,
  product_name text,
  product_status public.catalog_product_status,
  status public.organization_product_access_status,
  enabled_at timestamptz,
  suspended_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_active_platform_admin(
    ARRAY['super_admin', 'operator']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'Active platform administrator role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    opa.id,
    opa.organization_id,
    opa.product_id,
    pp.module_id,
    pp.name,
    pp.status,
    opa.status,
    opa.enabled_at,
    opa.suspended_at,
    opa.revoked_at,
    opa.updated_at
  FROM public.organization_product_access AS opa
  INNER JOIN public.platform_products AS pp ON pp.id = opa.product_id
  WHERE opa.organization_id = target_organization_id
  ORDER BY pp.name ASC, opa.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_organization_product_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_organization_product_access(uuid) TO authenticated;

-- Creates or updates a catalog product and transitions its status atomically with audit log.
-- Restricted strictly to active super_admin operators.
CREATE OR REPLACE FUNCTION public.admin_save_platform_product(
  p_module_id text,
  p_name text,
  p_description text,
  p_target_status public.catalog_product_status
)
RETURNS public.platform_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid := auth.uid();
  existing_product public.platform_products;
  saved_product public.platform_products;
  audit_action text;
BEGIN
  IF actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to manage catalog products'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO existing_product
  FROM public.platform_products AS p
  WHERE p.module_id = btrim(p_module_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    IF p_target_status = 'retired'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Cannot create a new catalog product directly in retired status'
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.platform_products (module_id, name, description, status)
    VALUES (
      btrim(p_module_id),
      btrim(p_name),
      NULLIF(btrim(COALESCE(p_description, '')), ''),
      p_target_status
    )
    RETURNING * INTO saved_product;

    audit_action := CASE
      WHEN saved_product.status = 'published'::public.catalog_product_status THEN 'catalog.product_published'
      ELSE 'catalog.product_created'
    END;
  ELSE
    UPDATE public.platform_products
    SET
      name = btrim(p_name),
      description = NULLIF(btrim(COALESCE(p_description, '')), ''),
      status = p_target_status
    WHERE id = existing_product.id
    RETURNING * INTO saved_product;

    audit_action := CASE
      WHEN existing_product.status IS DISTINCT FROM saved_product.status
        AND saved_product.status = 'published'::public.catalog_product_status THEN 'catalog.product_published'
      WHEN existing_product.status IS DISTINCT FROM saved_product.status
        AND saved_product.status = 'retired'::public.catalog_product_status THEN 'catalog.product_retired'
      ELSE 'catalog.product_updated'
    END;
  END IF;

  PERFORM private.record_platform_audit_event(
    actor_id,
    audit_action,
    'platform_product',
    saved_product.id::text,
    jsonb_build_object(
      'module_id', saved_product.module_id,
      'status', saved_product.status::text
    )
  );

  RETURN saved_product;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_save_platform_product(text, text, text, public.catalog_product_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_platform_product(text, text, text, public.catalog_product_status) TO authenticated;

-- Enables, suspends, or revokes organization product access atomically with audit log.
-- Available to active super_admin and operator roles.
CREATE OR REPLACE FUNCTION public.admin_set_organization_product_access(
  target_organization_id uuid,
  target_product_id uuid,
  target_status public.organization_product_access_status
)
RETURNS public.organization_product_access
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid := auth.uid();
  target_org_exists boolean := false;
  target_product public.platform_products;
  existing_access public.organization_product_access;
  saved_access public.organization_product_access;
  audit_action text;
BEGIN
  IF actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin', 'operator']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'Active platform administrator role required to modify organization product access'
      USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.organizations AS o WHERE o.id = target_organization_id
  )
  INTO target_org_exists;

  IF NOT target_org_exists THEN
    RAISE EXCEPTION 'Target organization not found'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO target_product
  FROM public.platform_products AS pp
  WHERE pp.id = target_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target catalog product not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF target_status = 'enabled'::public.organization_product_access_status
    AND target_product.status <> 'published'::public.catalog_product_status THEN
    RAISE EXCEPTION 'Only published commercial products can be enabled for organizations'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO existing_access
  FROM public.organization_product_access AS opa
  WHERE opa.organization_id = target_organization_id
    AND opa.product_id = target_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    IF target_status <> 'enabled'::public.organization_product_access_status THEN
      RAISE EXCEPTION 'Cannot suspend or revoke access that has not been enabled'
        USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.organization_product_access (
      organization_id,
      product_id,
      status,
      enabled_at
    )
    VALUES (
      target_organization_id,
      target_product_id,
      'enabled'::public.organization_product_access_status,
      now()
    )
    RETURNING * INTO saved_access;
  ELSE
    UPDATE public.organization_product_access
    SET
      status = target_status,
      enabled_at = CASE
        WHEN target_status = 'enabled'::public.organization_product_access_status THEN now()
        ELSE existing_access.enabled_at
      END,
      suspended_at = CASE
        WHEN target_status = 'suspended'::public.organization_product_access_status THEN now()
        ELSE existing_access.suspended_at
      END,
      revoked_at = CASE
        WHEN target_status = 'revoked'::public.organization_product_access_status THEN now()
        ELSE existing_access.revoked_at
      END
    WHERE id = existing_access.id
    RETURNING * INTO saved_access;
  END IF;

  audit_action := CASE
    WHEN target_status = 'enabled'::public.organization_product_access_status THEN 'org_access.enabled'
    WHEN target_status = 'suspended'::public.organization_product_access_status THEN 'org_access.suspended'
    ELSE 'org_access.revoked'
  END;

  PERFORM private.record_platform_audit_event(
    actor_id,
    audit_action,
    'organization_product_access',
    saved_access.id::text,
    jsonb_build_object(
      'organization_id', target_organization_id::text,
      'product_id', target_product_id::text,
      'module_id', target_product.module_id,
      'status', target_status::text
    )
  );

  RETURN saved_access;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_organization_product_access(uuid, uuid, public.organization_product_access_status) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_organization_product_access(uuid, uuid, public.organization_product_access_status) TO authenticated;

-- Lists administrator accounts (strictly super_admin).
CREATE OR REPLACE FUNCTION public.admin_list_administrators()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  email text,
  display_name text,
  role public.platform_admin_role,
  status public.platform_admin_status,
  created_at timestamptz,
  updated_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to list platform administrators'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id,
    a.user_id,
    u.email::text,
    p.display_name,
    a.role,
    a.status,
    a.created_at,
    a.updated_at,
    a.revoked_at
  FROM public.platform_administrators AS a
  INNER JOIN auth.users AS u ON u.id = a.user_id
  LEFT JOIN public.profiles AS p ON p.id = a.user_id
  ORDER BY a.status ASC, a.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_administrators() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_administrators() TO authenticated;

-- Grants administrator access to an existing verified auth user (strictly super_admin).
CREATE OR REPLACE FUNCTION public.admin_grant_platform_administrator(
  target_email text,
  target_role public.platform_admin_role
)
RETURNS public.platform_administrators
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid := auth.uid();
  normalized_email text := lower(btrim(COALESCE(target_email, '')));
  target_auth_user auth.users;
  existing_admin public.platform_administrators;
  created_admin public.platform_administrators;
BEGIN
  IF actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to grant platform administrator access'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO target_auth_user
  FROM auth.users AS u
  WHERE lower(u.email) = normalized_email;

  IF NOT FOUND OR target_auth_user.email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Target user must exist with a verified email address'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO existing_admin
  FROM public.platform_administrators AS a
  WHERE a.user_id = target_auth_user.id
  FOR UPDATE;

  IF FOUND THEN
    IF existing_admin.status = 'revoked'::public.platform_admin_status THEN
      RAISE EXCEPTION 'Target administrator record is revoked; reactivate explicitly instead'
        USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'Target user is already an active platform administrator'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.platform_administrators (
    user_id,
    role,
    status,
    created_by
  )
  VALUES (
    target_auth_user.id,
    target_role,
    'active'::public.platform_admin_status,
    actor_id
  )
  RETURNING * INTO created_admin;

  PERFORM private.record_platform_audit_event(
    actor_id,
    'admin.granted',
    'platform_administrator',
    created_admin.id::text,
    jsonb_build_object('role', created_admin.role::text)
  );

  RETURN created_admin;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_grant_platform_administrator(text, public.platform_admin_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_platform_administrator(text, public.platform_admin_role) TO authenticated;

-- Updates role, revokes, or reactivates an existing administrator (strictly super_admin).
CREATE OR REPLACE FUNCTION public.admin_manage_platform_administrator(
  target_admin_id uuid,
  operation text,
  next_role public.platform_admin_role DEFAULT NULL
)
RETURNS public.platform_administrators
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid := auth.uid();
  existing_admin public.platform_administrators;
  updated_admin public.platform_administrators;
  audit_action text;
BEGIN
  IF actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to modify platform administrators'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO existing_admin
  FROM public.platform_administrators AS a
  WHERE a.id = target_admin_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Platform administrator record not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF operation = 'set_role' THEN
    IF next_role IS NULL THEN
      RAISE EXCEPTION 'A role must be provided for set_role operation'
        USING ERRCODE = 'P0001';
    END IF;
    IF existing_admin.status <> 'active'::public.platform_admin_status THEN
      RAISE EXCEPTION 'Cannot change role of a revoked administrator; reactivate first'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.platform_administrators
    SET role = next_role
    WHERE id = existing_admin.id
    RETURNING * INTO updated_admin;
    audit_action := 'admin.role_updated';

  ELSIF operation = 'revoke' THEN
    UPDATE public.platform_administrators
    SET
      status = 'revoked'::public.platform_admin_status,
      revoked_at = now(),
      revoked_by = actor_id
    WHERE id = existing_admin.id
    RETURNING * INTO updated_admin;
    audit_action := 'admin.revoked';

  ELSIF operation = 'reactivate' THEN
    UPDATE public.platform_administrators
    SET
      status = 'active'::public.platform_admin_status,
      role = COALESCE(next_role, existing_admin.role),
      revoked_at = NULL,
      revoked_by = NULL
    WHERE id = existing_admin.id
    RETURNING * INTO updated_admin;
    audit_action := 'admin.reactivated';

  ELSE
    RAISE EXCEPTION 'Unsupported platform administrator operation: %', operation
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM private.record_platform_audit_event(
    actor_id,
    audit_action,
    'platform_administrator',
    updated_admin.id::text,
    jsonb_build_object(
      'role', updated_admin.role::text,
      'status', updated_admin.status::text
    )
  );

  RETURN updated_admin;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_platform_administrator(uuid, text, public.platform_admin_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_platform_administrator(uuid, text, public.platform_admin_role) TO authenticated;
