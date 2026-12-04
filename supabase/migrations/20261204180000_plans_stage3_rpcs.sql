-- =============================================================================
-- Milestone 04.2 — Stage 3 Narrow Scoped RPCs
-- =============================================================================
-- Forward-only migration adding:
--   1. public.admin_update_draft_product_plan_price(...) (super_admin only)
--   2. public.create_organization_subscription(...) (authenticated org owner/admin)
-- Preserves all RLS policies, private lifecycle boundaries, actor verification,
-- ISO 4217 currency checks, immutable snapshots, and zero access sync.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Draft Plan Price Update RPC (super_admin only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_draft_product_plan_price(
  p_price_id uuid,
  p_billing_interval public.billing_interval,
  p_currency text,
  p_unit_amount_minor bigint,
  p_effective_from timestamptz DEFAULT NULL,
  p_effective_until timestamptz DEFAULT NULL
)
RETURNS public.product_plan_prices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_normalized_currency text := upper(btrim(COALESCE(p_currency, '')));
  v_existing public.product_plan_prices;
  v_updated public.product_plan_prices;
BEGIN
  IF v_actor_id IS NULL
    OR auth.role() IS DISTINCT FROM 'authenticated'
    OR NOT private.is_active_platform_admin(
      ARRAY['super_admin']::public.platform_admin_role[]
    ) THEN
    RAISE EXCEPTION 'super_admin role required to update draft plan prices'
      USING ERRCODE = '42501';
  END IF;

  IF v_normalized_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Currency code must be a 3-letter ISO 4217 code'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.iso_4217_currencies AS c
    WHERE c.code = v_normalized_currency
      AND c.is_active = true
  ) THEN
    RAISE EXCEPTION 'Unsupported or inactive ISO 4217 currency code: %', v_normalized_currency
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.product_plan_prices AS pr
  WHERE pr.id = p_price_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target plan price not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.status <> 'draft'::public.plan_price_status THEN
    RAISE EXCEPTION 'Only draft plan prices can have their terms edited'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.product_plan_prices
  SET
    billing_interval = p_billing_interval,
    currency = v_normalized_currency,
    unit_amount_minor = p_unit_amount_minor,
    effective_from = p_effective_from,
    effective_until = p_effective_until
  WHERE id = v_existing.id
  RETURNING * INTO v_updated;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    'plan_price.updated',
    'product_plan_price',
    v_updated.id::text,
    pg_catalog.jsonb_build_object(
      'plan_id', v_updated.plan_id::text,
      'billing_interval', v_updated.billing_interval::text,
      'currency', v_updated.currency,
      'unit_amount_minor', v_updated.unit_amount_minor,
      'status', v_updated.status::text
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_draft_product_plan_price(
  uuid,
  public.billing_interval,
  text,
  bigint,
  timestamptz,
  timestamptz
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_draft_product_plan_price(
  uuid,
  public.billing_interval,
  text,
  bigint,
  timestamptz,
  timestamptz
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Scoped Organization Subscription Creation RPC (Org Owner / Admin Only)
-- -----------------------------------------------------------------------------
-- Keeps private.create_organization_subscription(...) unexposed while enabling
-- authenticated organization owners/admins to create plan-backed subscriptions
-- using verified auth.uid() session context (never spoofing actor identity and
-- never modifying organization_product_access).
CREATE OR REPLACE FUNCTION public.create_organization_subscription(
  p_organization_id uuid,
  p_product_id uuid,
  p_plan_id uuid,
  p_plan_price_id uuid,
  p_initial_status public.subscription_status DEFAULT 'pending'::public.subscription_status,
  p_period_starts_at timestamptz DEFAULT NULL,
  p_period_ends_at timestamptz DEFAULT NULL,
  p_trial_ends_at timestamptz DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS public.organization_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
BEGIN
  IF v_actor_id IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Authenticated session required to create an organization subscription'
      USING ERRCODE = '42501';
  END IF;

  IF p_organization_id IS NULL
    OR p_product_id IS NULL
    OR p_plan_id IS NULL
    OR p_plan_price_id IS NULL THEN
    RAISE EXCEPTION 'Organization, product, plan, and price identifiers are all required'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_memberships AS m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = v_actor_id
      AND m.role IN ('owner'::public.organization_role, 'admin'::public.organization_role)
  ) THEN
    RAISE EXCEPTION 'Organization owner or admin permission required to create a subscription'
      USING ERRCODE = '42501';
  END IF;

  RETURN private.create_organization_subscription(
    p_organization_id,
    p_product_id,
    p_initial_status,
    NULL,
    'organization_member'::public.subscription_actor_type,
    p_period_starts_at,
    p_period_ends_at,
    p_trial_ends_at,
    COALESCE(p_metadata, '{}'::jsonb),
    p_plan_id,
    p_plan_price_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization_subscription(
  uuid,
  uuid,
  uuid,
  uuid,
  public.subscription_status,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_organization_subscription(
  uuid,
  uuid,
  uuid,
  uuid,
  public.subscription_status,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb
) TO authenticated;
