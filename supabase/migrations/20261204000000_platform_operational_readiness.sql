-- =============================================================================
-- Milestone 03.5 — Platform Operational Readiness
-- =============================================================================
-- Additive, non-destructive migration supporting:
--   1. Indexed audit-log filtering by actor and action.
--   2. Safe aggregate per-product organization access counts (zero tenant PII).
--   3. Read-only audit actor attribution for super_admin and operator roles.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Composite Audit Indexes for Bounded Filtered Inspection
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS platform_admin_audit_events_actor_created_idx
  ON public.platform_admin_audit_events (actor_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS platform_admin_audit_events_action_created_idx
  ON public.platform_admin_audit_events (action, created_at DESC, id DESC);

-- -----------------------------------------------------------------------------
-- 2. Aggregate Organization Product Access Summary RPC
-- -----------------------------------------------------------------------------
-- Returns integer status counts grouped strictly by catalog product_id so
-- platform diagnostics can report adoption counts and retired-product drift
-- without exposing any customer organization IDs, slugs, names, or business data.
CREATE OR REPLACE FUNCTION public.admin_get_product_access_summary()
RETURNS TABLE (
  product_id uuid,
  enabled_count bigint,
  suspended_count bigint,
  revoked_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin', 'operator']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'Active platform administrator role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    opa.product_id,
    COUNT(*) FILTER (WHERE opa.status = 'enabled'::public.organization_product_access_status)::bigint,
    COUNT(*) FILTER (WHERE opa.status = 'suspended'::public.organization_product_access_status)::bigint,
    COUNT(*) FILTER (WHERE opa.status = 'revoked'::public.organization_product_access_status)::bigint
  FROM public.organization_product_access AS opa
  GROUP BY opa.product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_product_access_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_product_access_summary() TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Audit Actor Lookup RPC (Scoped to Admin & Audit Actors Only)
-- -----------------------------------------------------------------------------
-- Allows active super_admin and operator accounts to filter audit events by
-- actor and resolve actor labels without exposing admin-management privileges.
CREATE OR REPLACE FUNCTION public.admin_list_audit_actors()
RETURNS TABLE (
  user_id uuid,
  email text,
  display_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin', 'operator']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'Active platform administrator role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT DISTINCT
    u.id AS user_id,
    u.email::text AS email,
    p.display_name AS display_name
  FROM (
    SELECT a.user_id AS id FROM public.platform_administrators AS a
    UNION
    SELECT e.actor_user_id AS id
    FROM public.platform_admin_audit_events AS e
    WHERE e.actor_user_id IS NOT NULL
  ) AS actor_ids
  INNER JOIN auth.users AS u ON u.id = actor_ids.id
  LEFT JOIN public.profiles AS p ON p.id = actor_ids.id
  ORDER BY u.email::text ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_audit_actors() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_audit_actors() TO authenticated;
