-- =============================================================================
-- Milestone 04.1 — Final Actor Attribution & Metadata Normalization Hardening
-- =============================================================================
-- Forward-only migration eliminating forged actor attribution when
-- auth.uid() IS NULL and normalizing punctuation variants in event metadata keys.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Punctuation-Normalized DB Event Metadata Safety Check
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.is_valid_subscription_event_metadata(p_metadata jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_key_count integer := 0;
  v_entry record;
  v_lower_key text;
  v_canonical_underscore text;
  v_compact text;
  v_value_type text;
BEGIN
  IF p_metadata IS NULL OR pg_catalog.jsonb_typeof(p_metadata) <> 'object' THEN
    RETURN false;
  END IF;

  IF pg_catalog.pg_column_size(p_metadata) > 4096 THEN
    RETURN false;
  END IF;

  FOR v_entry IN SELECT key, value FROM pg_catalog.jsonb_each(p_metadata) LOOP
    v_key_count := v_key_count + 1;
    IF v_key_count > 16 THEN
      RETURN false;
    END IF;

    IF v_entry.key <> pg_catalog.btrim(v_entry.key)
      OR pg_catalog.char_length(v_entry.key) < 1
      OR pg_catalog.char_length(v_entry.key) > 48 THEN
      RETURN false;
    END IF;

    v_lower_key := pg_catalog.lower(v_entry.key);
    -- Collapse separators (hyphens, dots, spaces, slashes, colons, etc.) so
    -- variants like api-key, access.token, service-role, and e-mail normalize identically.
    v_canonical_underscore := pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(v_lower_key, '[^a-z0-9]+', '_', 'g'),
      '^_+|_+$',
      '',
      'g'
    );
    v_compact := pg_catalog.regexp_replace(v_lower_key, '[^a-z0-9]+', '', 'g');

    IF v_compact IN ('email', 'phone', 'address', 'ssn', 'passwd', 'jwt', 'bearer')
      OR v_canonical_underscore ~ '(^|_)(email|phone|address|ssn|passwd|jwt|bearer)(_|$)'
      OR v_compact ~ '(password|secret|token|apikey|servicerole|cookie|allowlist|privatekey|authorization|credential)' THEN
      RETURN false;
    END IF;

    v_value_type := pg_catalog.jsonb_typeof(v_entry.value);
    IF v_value_type NOT IN ('string', 'number', 'boolean', 'null') THEN
      RETURN false;
    END IF;

    IF v_value_type = 'string'
      AND pg_catalog.char_length(v_entry.value #>> '{}') > 160 THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.is_valid_subscription_event_metadata(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Cryptographically Grounded Actor Identity Resolution & Authorization
-- -----------------------------------------------------------------------------
-- System operations:
--   - Require auth.uid() IS NULL and p_actor_user_id IS NULL -> actor_user_id = NULL.
-- Human operations (organization_member, platform_admin):
--   - Require an authenticated Supabase session (auth.uid() IS NOT NULL and
--     COALESCE(auth.role(), 'authenticated') = 'authenticated').
--   - Reject unauthenticated/service-role/postgres calls where auth.uid() IS NULL
--     even if caller supplies an arbitrary p_actor_user_id.
--   - Never accept p_actor_user_id differing from auth.uid(); derive identity
--     strictly from auth.uid() before verifying org role or active platform admin.
CREATE OR REPLACE FUNCTION private.resolve_and_verify_subscription_actor(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_actor_type public.subscription_actor_type
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_auth_role text := auth.role();
  v_effective_actor_id uuid;
BEGIN
  IF p_actor_type IS NULL THEN
    RAISE EXCEPTION 'Subscription actor type is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_actor_type = 'system'::public.subscription_actor_type THEN
    IF v_auth_uid IS NOT NULL THEN
      RAISE EXCEPTION 'Authenticated session context cannot assert system actor attribution'
        USING ERRCODE = '42501';
    END IF;

    IF p_actor_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'System subscription actions must not attribute a user actor_user_id'
        USING ERRCODE = '42501';
    END IF;

    RETURN NULL;
  END IF;

  -- Human-attributed operations require a verified Supabase Auth session context.
  -- Privileged credentials (postgres / service_role) with auth.uid() IS NULL cannot
  -- forge human actor attribution by passing p_actor_user_id.
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION 'Human-initiated subscription operations require an authenticated session identity'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_auth_role, 'authenticated') <> 'authenticated' THEN
    RAISE EXCEPTION 'Human actor attribution requires an authenticated session role'
      USING ERRCODE = '42501';
  END IF;

  IF p_actor_user_id IS NOT NULL AND p_actor_user_id IS DISTINCT FROM v_auth_uid THEN
    RAISE EXCEPTION 'Actor identity mismatch with authenticated session'
      USING ERRCODE = '42501';
  END IF;

  v_effective_actor_id := v_auth_uid;

  IF p_actor_type = 'organization_member'::public.subscription_actor_type THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.organization_memberships AS m
      WHERE m.organization_id = p_organization_id
        AND m.user_id = v_effective_actor_id
        AND m.role IN ('owner'::public.organization_role, 'admin'::public.organization_role)
    ) THEN
      RAISE EXCEPTION 'Actor lacks organization owner or admin authority for subscription operation'
        USING ERRCODE = '42501';
    END IF;

    RETURN v_effective_actor_id;
  END IF;

  IF p_actor_type = 'platform_admin'::public.subscription_actor_type THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.platform_administrators AS pa
      WHERE pa.user_id = v_effective_actor_id
        AND pa.status = 'active'::public.platform_admin_status
    ) THEN
      RAISE EXCEPTION 'Actor is not an active platform administrator'
        USING ERRCODE = '42501';
    END IF;

    RETURN v_effective_actor_id;
  END IF;

  RAISE EXCEPTION 'Unsupported subscription actor type: %', p_actor_type
    USING ERRCODE = '22023';
END;
$$;

-- Reaffirm strict least-privilege revocation across all private subscription functions.
REVOKE ALL ON FUNCTION private.resolve_and_verify_subscription_actor(
  uuid,
  uuid,
  public.subscription_actor_type
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.create_organization_subscription(
  uuid,
  uuid,
  public.subscription_status,
  uuid,
  public.subscription_actor_type,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.transition_organization_subscription(
  uuid,
  text,
  uuid,
  public.subscription_actor_type,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.guard_organization_subscription_changes()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.verify_subscription_event_parent()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.block_subscription_event_mutation()
  FROM PUBLIC, anon, authenticated, service_role;
