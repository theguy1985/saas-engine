-- =============================================================================
-- Milestone 04.2 — Stage 3 Targeted Database Corrections
-- =============================================================================
-- Forward-only migration addressing:
--   1. Authoritative ISO 4217 Table A.1 minor-unit exponents & active set parity
--      against SIX Financial Information list-one.xml (Published 2026-09-17).
--   2. Partial-update contract for public.admin_update_draft_product_plan(...)
--      so omitted fields preserve existing values without destructive defaults.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. ISO 4217 Table A.1 Minor-Unit Corrections (Edition: 2026-09-17)
-- -----------------------------------------------------------------------------
-- Correct 12 circulating currencies previously assigned CLDR/display rounding (0)
-- instead of their authoritative ISO 4217 Table A.1 minor-unit exponent (2).
UPDATE public.iso_4217_currencies
SET minor_units = 2
WHERE code IN (
  'AFN',
  'ALL',
  'IRR',
  'KPW',
  'LAK',
  'LBP',
  'MGA',
  'MMK',
  'RSD',
  'SOS',
  'SYP',
  'YER'
);

-- Deactivate historic denominations moved from Table A.1 to Table A.3 prior to
-- edition 2026-09-17 (ANG superseded by XCG on 2025-03-31 via Amendment 176;
-- BGN superseded by EUR on 2026-01-01 via Amendment 180). Retain rows to protect
-- ON DELETE RESTRICT foreign keys on historical prices and snapshots.
UPDATE public.iso_4217_currencies
SET is_active = false
WHERE code IN ('ANG', 'BGN');

-- -----------------------------------------------------------------------------
-- 2. Partial Update Contract for Draft Product Plans (super_admin only)
-- -----------------------------------------------------------------------------
-- Drop the legacy 4-argument overload so only one unambiguous RPC exists.
DROP FUNCTION IF EXISTS public.admin_update_draft_product_plan(uuid, text, text, integer);

CREATE OR REPLACE FUNCTION public.admin_update_draft_product_plan(
  p_plan_id uuid,
  p_name text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_clear_description boolean DEFAULT false,
  p_display_order integer DEFAULT NULL
)
RETURNS public.product_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_existing public.product_plans;
  v_updated public.product_plans;
  v_next_name text;
  v_next_description text;
  v_next_display_order integer;
BEGIN
  IF v_actor_id IS NULL
    OR auth.role() IS DISTINCT FROM 'authenticated'
    OR NOT private.is_active_platform_admin(
      ARRAY['super_admin']::public.platform_admin_role[]
    ) THEN
    RAISE EXCEPTION 'super_admin role required to edit draft product plans'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(p_clear_description, false) AND p_description IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot supply both p_description and p_clear_description = true'
      USING ERRCODE = '22023';
  END IF;

  IF p_name IS NULL
    AND p_description IS NULL
    AND NOT COALESCE(p_clear_description, false)
    AND p_display_order IS NULL THEN
    RAISE EXCEPTION 'At least one editable draft plan field (name, description, or display_order) is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.product_plans AS pl
  WHERE pl.id = p_plan_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target product plan not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.status <> 'draft'::public.product_plan_status THEN
    RAISE EXCEPTION 'Only draft product plans can have their details edited'
      USING ERRCODE = 'P0001';
  END IF;

  v_next_name := CASE
    WHEN p_name IS NULL THEN v_existing.name
    ELSE btrim(p_name)
  END;

  v_next_description := CASE
    WHEN COALESCE(p_clear_description, false) THEN NULL
    WHEN p_description IS NOT NULL THEN NULLIF(btrim(p_description), '')
    ELSE v_existing.description
  END;

  v_next_display_order := COALESCE(p_display_order, v_existing.display_order);

  UPDATE public.product_plans
  SET
    name = v_next_name,
    description = v_next_description,
    display_order = v_next_display_order
  WHERE id = v_existing.id
  RETURNING * INTO v_updated;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    'plan.updated',
    'product_plan',
    v_updated.id::text,
    pg_catalog.jsonb_build_object(
      'product_id', v_updated.product_id::text,
      'code', v_updated.code,
      'status', v_updated.status::text,
      'updated_fields', pg_catalog.to_jsonb(
        pg_catalog.array_remove(
          ARRAY[
            CASE WHEN p_name IS NOT NULL THEN 'name' ELSE NULL END,
            CASE
              WHEN p_description IS NOT NULL OR COALESCE(p_clear_description, false)
              THEN 'description'
              ELSE NULL
            END,
            CASE WHEN p_display_order IS NOT NULL THEN 'display_order' ELSE NULL END
          ]::text[],
          NULL
        )
      )
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_draft_product_plan(
  uuid,
  text,
  text,
  boolean,
  integer
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_draft_product_plan(
  uuid,
  text,
  text,
  boolean,
  integer
) TO authenticated;
