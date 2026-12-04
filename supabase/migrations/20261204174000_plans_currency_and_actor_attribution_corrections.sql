-- =============================================================================
-- Milestone 04.2 — Stage 2 Targeted Corrections:
--   A. Trusted Subscription Actor Attribution (Strict auth.uid() & auth.role())
--   B. Authoritative ISO 4217 Currency Allowlist & Snapshot Enforcement
-- =============================================================================
-- Forward-only migration tightening actor identity derivation and replacing
-- format-only currency regex checks with a maintained ISO 4217 reference table.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Authoritative ISO 4217 Circulating Currency Reference Table
-- -----------------------------------------------------------------------------
-- Seeds active circulating ISO 4217 Table A.1 currencies (155 active codes).
-- Excludes non-monetary/metal/test/unit-of-account codes (XAU, XAG, XPT, XPD,
-- XTS, XXX, XDR, XSU) and retired legacy codes (CUC, HRK, SLL, SVC, ZWL).
-- Updates must be applied via forward-only migrations inserting new codes or
-- toggling is_active = false without deleting referenced historical rows.
CREATE TABLE public.iso_4217_currencies (
  code text PRIMARY KEY,
  minor_units smallint NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  CONSTRAINT iso_4217_currencies_code_format CHECK (
    code = upper(btrim(code))
    AND code ~ '^[A-Z]{3}$'
  ),
  CONSTRAINT iso_4217_currencies_minor_units_range CHECK (minor_units BETWEEN 0 AND 4)
);

ALTER TABLE public.iso_4217_currencies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.iso_4217_currencies FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.iso_4217_currencies TO authenticated;

CREATE POLICY iso_4217_currencies_select_authenticated
  ON public.iso_4217_currencies
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL);

INSERT INTO public.iso_4217_currencies (code, minor_units, is_active) VALUES
  ('AED', 2, true), ('AFN', 0, true), ('ALL', 0, true), ('AMD', 2, true), ('ANG', 2, true),
  ('AOA', 2, true), ('ARS', 2, true), ('AUD', 2, true), ('AWG', 2, true), ('AZN', 2, true),
  ('BAM', 2, true), ('BBD', 2, true), ('BDT', 2, true), ('BGN', 2, true), ('BHD', 3, true),
  ('BIF', 0, true), ('BMD', 2, true), ('BND', 2, true), ('BOB', 2, true), ('BRL', 2, true),
  ('BSD', 2, true), ('BTN', 2, true), ('BWP', 2, true), ('BYN', 2, true), ('BZD', 2, true),
  ('CAD', 2, true), ('CDF', 2, true), ('CHF', 2, true), ('CLP', 0, true), ('CNY', 2, true),
  ('COP', 2, true), ('CRC', 2, true), ('CUP', 2, true), ('CVE', 2, true), ('CZK', 2, true),
  ('DJF', 0, true), ('DKK', 2, true), ('DOP', 2, true), ('DZD', 2, true), ('EGP', 2, true),
  ('ERN', 2, true), ('ETB', 2, true), ('EUR', 2, true), ('FJD', 2, true), ('FKP', 2, true),
  ('GBP', 2, true), ('GEL', 2, true), ('GHS', 2, true), ('GIP', 2, true), ('GMD', 2, true),
  ('GNF', 0, true), ('GTQ', 2, true), ('GYD', 2, true), ('HKD', 2, true), ('HNL', 2, true),
  ('HTG', 2, true), ('HUF', 2, true), ('IDR', 2, true), ('ILS', 2, true), ('INR', 2, true),
  ('IQD', 3, true), ('IRR', 0, true), ('ISK', 0, true), ('JMD', 2, true), ('JOD', 3, true),
  ('JPY', 0, true), ('KES', 2, true), ('KGS', 2, true), ('KHR', 2, true), ('KMF', 0, true),
  ('KPW', 0, true), ('KRW', 0, true), ('KWD', 3, true), ('KYD', 2, true), ('KZT', 2, true),
  ('LAK', 0, true), ('LBP', 0, true), ('LKR', 2, true), ('LRD', 2, true), ('LSL', 2, true),
  ('LYD', 3, true), ('MAD', 2, true), ('MDL', 2, true), ('MGA', 0, true), ('MKD', 2, true),
  ('MMK', 0, true), ('MNT', 2, true), ('MOP', 2, true), ('MRU', 2, true), ('MUR', 2, true),
  ('MVR', 2, true), ('MWK', 2, true), ('MXN', 2, true), ('MYR', 2, true), ('MZN', 2, true),
  ('NAD', 2, true), ('NGN', 2, true), ('NIO', 2, true), ('NOK', 2, true), ('NPR', 2, true),
  ('NZD', 2, true), ('OMR', 3, true), ('PAB', 2, true), ('PEN', 2, true), ('PGK', 2, true),
  ('PHP', 2, true), ('PKR', 2, true), ('PLN', 2, true), ('PYG', 0, true), ('QAR', 2, true),
  ('RON', 2, true), ('RSD', 0, true), ('RUB', 2, true), ('RWF', 0, true), ('SAR', 2, true),
  ('SBD', 2, true), ('SCR', 2, true), ('SDG', 2, true), ('SEK', 2, true), ('SGD', 2, true),
  ('SHP', 2, true), ('SLE', 2, true), ('SOS', 0, true), ('SRD', 2, true), ('SSP', 2, true),
  ('STN', 2, true), ('SYP', 0, true), ('SZL', 2, true), ('THB', 2, true), ('TJS', 2, true),
  ('TMT', 2, true), ('TND', 3, true), ('TOP', 2, true), ('TRY', 2, true), ('TTD', 2, true),
  ('TWD', 2, true), ('TZS', 2, true), ('UAH', 2, true), ('UGX', 0, true), ('USD', 2, true),
  ('UYU', 2, true), ('UZS', 2, true), ('VES', 2, true), ('VND', 0, true), ('VUV', 0, true),
  ('WST', 2, true), ('XAF', 0, true), ('XCD', 2, true), ('XCG', 2, true), ('XOF', 0, true),
  ('XPF', 0, true), ('YER', 0, true), ('ZAR', 2, true), ('ZMW', 2, true), ('ZWG', 2, true)
ON CONFLICT (code) DO NOTHING;

-- Bind both plan prices and subscription commercial snapshots to iso_4217_currencies.
ALTER TABLE public.product_plan_prices
  ADD CONSTRAINT product_plan_prices_currency_fk
    FOREIGN KEY (currency)
    REFERENCES public.iso_4217_currencies(code)
    ON DELETE RESTRICT;

ALTER TABLE public.organization_subscriptions
  ADD CONSTRAINT org_sub_currency_snapshot_fk
    FOREIGN KEY (currency_snapshot)
    REFERENCES public.iso_4217_currencies(code)
    ON DELETE RESTRICT;

-- Enforce active ISO 4217 currency membership on new/published plan prices cleanly.
CREATE OR REPLACE FUNCTION private.guard_product_plan_price_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  plan_row public.product_plans;
  product_row public.platform_products;
  currency_row public.iso_4217_currencies;
BEGIN
  SELECT *
  INTO plan_row
  FROM public.product_plans AS pl
  WHERE pl.id = NEW.plan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target product plan not found'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO product_row
  FROM public.platform_products AS pp
  WHERE pp.id = plan_row.product_id;

  IF TG_OP = 'INSERT'
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR (
      NEW.status = 'published'::public.plan_price_status
      AND OLD.status = 'draft'::public.plan_price_status
    ) THEN
    SELECT *
    INTO currency_row
    FROM public.iso_4217_currencies AS c
    WHERE c.code = NEW.currency;

    IF NOT FOUND OR NOT currency_row.is_active THEN
      RAISE EXCEPTION 'Unsupported or inactive ISO 4217 currency code: %', NEW.currency
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'retired'::public.plan_price_status THEN
      RAISE EXCEPTION 'Cannot create a new plan price directly in retired status'
        USING ERRCODE = 'P0001';
    END IF;

    IF plan_row.status = 'archived'::public.product_plan_status THEN
      RAISE EXCEPTION 'Archived product plans cannot accept new prices'
        USING ERRCODE = 'P0001';
    END IF;

    IF NEW.status = 'published'::public.plan_price_status THEN
      IF plan_row.status <> 'published'::public.product_plan_status
        OR product_row.status <> 'published'::public.catalog_product_status THEN
        RAISE EXCEPTION 'Prices can only be published for a published plan and commercial product'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.plan_id IS DISTINCT FROM OLD.plan_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Plan price plan_id and creation metadata cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'retired'::public.plan_price_status THEN
    RAISE EXCEPTION 'Retired plan prices are immutable and cannot transition back'
      USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status = 'published'::public.plan_price_status THEN
    IF NEW.billing_interval IS DISTINCT FROM OLD.billing_interval
      OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.unit_amount_minor IS DISTINCT FROM OLD.unit_amount_minor
      OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
      OR NEW.effective_until IS DISTINCT FROM OLD.effective_until
      OR NEW.published_at IS DISTINCT FROM OLD.published_at THEN
      RAISE EXCEPTION 'Published plan prices are immutable; retire and create a new price version instead'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status <> 'retired'::public.plan_price_status THEN
      RAISE EXCEPTION 'Published plan prices can only transition to retired'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.status = 'published'::public.plan_price_status THEN
    IF plan_row.status <> 'published'::public.product_plan_status
      OR product_row.status <> 'published'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Cannot publish price for a draft or archived plan or non-published product'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_product_plan_price_changes()
  FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Strict Trusted Actor Attribution Enforcement
-- -----------------------------------------------------------------------------
-- Requires BOTH non-null auth.uid() AND auth.role() = 'authenticated' (no fallback
-- when claim.role is absent/non-authenticated) for any human-attributed operation.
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
    IF v_auth_uid IS NOT NULL OR v_auth_role IN ('anon', 'authenticated') THEN
      RAISE EXCEPTION 'Authenticated session context cannot assert system actor attribution'
        USING ERRCODE = '42501';
    END IF;

    IF p_actor_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'System subscription actions must not attribute a user actor_user_id'
        USING ERRCODE = '42501';
    END IF;

    RETURN NULL;
  END IF;

  -- Human-attributed operations require an independently verified authenticated session
  -- context (both non-null auth.uid() and auth.role() = 'authenticated').
  -- Never accept caller-supplied p_actor_user_id when auth.uid() IS NULL.
  IF v_auth_uid IS NULL OR v_auth_role IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Human-initiated subscription operations require an authenticated session identity and role'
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

REVOKE ALL ON FUNCTION private.resolve_and_verify_subscription_actor(
  uuid,
  uuid,
  public.subscription_actor_type
) FROM PUBLIC, anon, authenticated, service_role;

-- Harden event insert trigger to prevent forging human actors or system actors even on direct SQL inserts.
CREATE OR REPLACE FUNCTION private.verify_subscription_event_parent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_auth_role text := auth.role();
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_subscriptions AS s
    WHERE s.id = NEW.subscription_id
      AND s.organization_id = NEW.organization_id
  ) THEN
    RAISE EXCEPTION 'Subscription event organization_id must match parent subscription'
      USING ERRCODE = '23503';
  END IF;

  IF NEW.actor_type = 'system'::public.subscription_actor_type THEN
    IF NEW.actor_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'System subscription events cannot set actor_user_id'
        USING ERRCODE = '42501';
    END IF;

    IF v_auth_uid IS NOT NULL OR v_auth_role IN ('anon', 'authenticated') THEN
      RAISE EXCEPTION 'Authenticated session context cannot write system subscription events'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.actor_type IN (
    'organization_member'::public.subscription_actor_type,
    'platform_admin'::public.subscription_actor_type
  ) THEN
    IF v_auth_uid IS NULL OR v_auth_role IS DISTINCT FROM 'authenticated' THEN
      RAISE EXCEPTION 'Human-attributed subscription events require an authenticated session identity and role'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.actor_user_id IS DISTINCT FROM v_auth_uid THEN
      RAISE EXCEPTION 'Subscription event actor_user_id must match authenticated session identity'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.verify_subscription_event_parent()
  FROM PUBLIC, anon, authenticated, service_role;

-- Harden guard_organization_subscription_changes on INSERT so created_by and currency_snapshot
-- cannot be forged via direct SQL inserts either.
CREATE OR REPLACE FUNCTION private.guard_organization_subscription_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  product_row public.platform_products;
  plan_row public.product_plans;
  price_row public.product_plan_prices;
  v_now timestamptz := now();
  v_auth_uid uuid := auth.uid();
  v_auth_role text := auth.role();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NOT NULL THEN
      IF v_auth_uid IS NULL
        OR v_auth_role IS DISTINCT FROM 'authenticated'
        OR NEW.created_by IS DISTINCT FROM v_auth_uid THEN
        RAISE EXCEPTION 'Subscription created_by must match authenticated session identity'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    SELECT *
    INTO product_row
    FROM public.platform_products AS pp
    WHERE pp.id = NEW.product_id;

    IF NOT FOUND OR product_row.status <> 'published'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Subscriptions require an existing published commercial catalog product'
        USING ERRCODE = 'P0001';
    END IF;

    IF product_row.module_id = 'projects' THEN
      RAISE EXCEPTION 'Internal modules cannot hold commercial subscriptions'
        USING ERRCODE = 'P0001';
    END IF;

    IF NEW.plan_id IS NOT NULL OR NEW.plan_price_id IS NOT NULL THEN
      SELECT *
      INTO plan_row
      FROM public.product_plans AS pl
      WHERE pl.id = NEW.plan_id
        AND pl.product_id = NEW.product_id;

      IF NOT FOUND OR plan_row.status <> 'published'::public.product_plan_status THEN
        RAISE EXCEPTION 'Subscriptions require a published plan belonging to the target product'
          USING ERRCODE = 'P0001';
      END IF;

      SELECT *
      INTO price_row
      FROM public.product_plan_prices AS pr
      WHERE pr.id = NEW.plan_price_id
        AND pr.plan_id = NEW.plan_id;

      IF NOT FOUND OR price_row.status <> 'published'::public.plan_price_status THEN
        RAISE EXCEPTION 'Subscriptions require a published price belonging to the selected plan'
          USING ERRCODE = 'P0001';
      END IF;

      IF price_row.effective_from > v_now
        OR (price_row.effective_until IS NOT NULL AND price_row.effective_until <= v_now) THEN
        RAISE EXCEPTION 'Selected plan price is outside its effective period'
          USING ERRCODE = 'P0001';
      END IF;

      IF NEW.plan_code_snapshot IS DISTINCT FROM plan_row.code
        OR NEW.plan_name_snapshot IS DISTINCT FROM plan_row.name
        OR NEW.billing_interval_snapshot IS DISTINCT FROM price_row.billing_interval
        OR NEW.currency_snapshot IS DISTINCT FROM price_row.currency
        OR NEW.unit_amount_minor_snapshot IS DISTINCT FROM price_row.unit_amount_minor THEN
        RAISE EXCEPTION 'Subscription commercial snapshots must match the verified plan and price records'
          USING ERRCODE = '42501';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM public.iso_4217_currencies AS c
        WHERE c.code = NEW.currency_snapshot
      ) THEN
        RAISE EXCEPTION 'Unsupported ISO 4217 currency snapshot: %', NEW.currency_snapshot
          USING ERRCODE = '22023';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Subscription organization_id, product_id, and creation metadata cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.plan_id IS DISTINCT FROM OLD.plan_id
    OR NEW.plan_price_id IS DISTINCT FROM OLD.plan_price_id
    OR NEW.plan_code_snapshot IS DISTINCT FROM OLD.plan_code_snapshot
    OR NEW.plan_name_snapshot IS DISTINCT FROM OLD.plan_name_snapshot
    OR NEW.billing_interval_snapshot IS DISTINCT FROM OLD.billing_interval_snapshot
    OR NEW.currency_snapshot IS DISTINCT FROM OLD.currency_snapshot
    OR NEW.unit_amount_minor_snapshot IS DISTINCT FROM OLD.unit_amount_minor_snapshot THEN
    RAISE EXCEPTION 'Subscription plan association and commercial snapshots are immutable'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN (
    'canceled'::public.subscription_status,
    'expired'::public.subscription_status
  ) THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Terminal subscription status (%) cannot transition to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    END IF;

    RAISE EXCEPTION 'Terminal subscription status (%) cannot be modified', OLD.status
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'pending'::public.subscription_status
      AND NEW.status NOT IN (
        'trialing'::public.subscription_status,
        'active'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    ELSIF OLD.status = 'trialing'::public.subscription_status
      AND NEW.status NOT IN (
        'active'::public.subscription_status,
        'past_due'::public.subscription_status,
        'suspended'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    ELSIF OLD.status = 'active'::public.subscription_status
      AND NEW.status NOT IN (
        'past_due'::public.subscription_status,
        'suspended'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    ELSIF OLD.status = 'past_due'::public.subscription_status
      AND NEW.status NOT IN (
        'active'::public.subscription_status,
        'suspended'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    ELSIF OLD.status = 'suspended'::public.subscription_status
      AND NEW.status NOT IN (
        'active'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
  END IF;

  IF OLD.status NOT IN (
    'trialing'::public.subscription_status,
    'active'::public.subscription_status,
    'past_due'::public.subscription_status
  ) THEN
    RAISE EXCEPTION 'Same-status updates are not permitted for subscription status %', OLD.status
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.cancel_at_period_end IS NOT DISTINCT FROM OLD.cancel_at_period_end THEN
    RAISE EXCEPTION 'Arbitrary same-status updates without cancellation scheduling/reverting are not permitted'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.started_at IS DISTINCT FROM OLD.started_at
    OR NEW.trial_starts_at IS DISTINCT FROM OLD.trial_starts_at
    OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
    OR NEW.current_period_starts_at IS DISTINCT FROM OLD.current_period_starts_at
    OR NEW.current_period_ends_at IS DISTINCT FROM OLD.current_period_ends_at
    OR NEW.canceled_at IS DISTINCT FROM OLD.canceled_at
    OR NEW.ended_at IS DISTINCT FROM OLD.ended_at THEN
    RAISE EXCEPTION 'Same-status cancellation updates cannot modify unrelated lifecycle timestamps'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.cancel_at_period_end AND NEW.cancel_requested_at IS NULL THEN
    RAISE EXCEPTION 'Scheduling cancellation requires cancel_requested_at'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT NEW.cancel_at_period_end AND NEW.cancel_requested_at IS NOT NULL THEN
    RAISE EXCEPTION 'Reverting cancellation must clear cancel_requested_at'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_organization_subscription_changes()
  FROM PUBLIC, anon, authenticated, service_role;

-- Update admin_create_product_plan_price to validate normalized ISO 4217 currency explicitly
-- and require authenticated session role consistently across admin plan/price RPCs.
CREATE OR REPLACE FUNCTION public.admin_create_product_plan_price(
  p_plan_id uuid,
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
  v_created public.product_plan_prices;
BEGIN
  IF v_actor_id IS NULL
    OR auth.role() IS DISTINCT FROM 'authenticated'
    OR NOT private.is_active_platform_admin(
      ARRAY['super_admin']::public.platform_admin_role[]
    ) THEN
    RAISE EXCEPTION 'super_admin role required to create product plan prices'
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

  INSERT INTO public.product_plan_prices (
    plan_id,
    billing_interval,
    currency,
    unit_amount_minor,
    status,
    effective_from,
    effective_until,
    created_by
  )
  VALUES (
    p_plan_id,
    p_billing_interval,
    v_normalized_currency,
    p_unit_amount_minor,
    'draft'::public.plan_price_status,
    p_effective_from,
    p_effective_until,
    v_actor_id
  )
  RETURNING * INTO v_created;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    'plan_price.created',
    'product_plan_price',
    v_created.id::text,
    pg_catalog.jsonb_build_object(
      'plan_id', v_created.plan_id::text,
      'billing_interval', v_created.billing_interval::text,
      'currency', v_created.currency,
      'unit_amount_minor', v_created.unit_amount_minor,
      'status', v_created.status::text
    )
  );

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_product_plan_price(
  uuid,
  public.billing_interval,
  text,
  bigint,
  timestamptz,
  timestamptz
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_product_plan_price(
  uuid,
  public.billing_interval,
  text,
  bigint,
  timestamptz,
  timestamptz
) TO authenticated;
