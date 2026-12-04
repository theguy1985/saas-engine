-- =============================================================================
-- Milestone 04.2 — Product Plans & Versioned Pricing Domain
-- =============================================================================
-- Forward-only additive migration establishing:
--   1. btree_gist extension for non-overlapping published effective price windows
--   2. public.product_plan_status, public.billing_interval, public.plan_price_status
--   3. public.product_plans & public.product_plan_prices with immutability guards
--   4. Least-privilege RLS exposing published offering and org-subscribed rows
--   5. Additive plan/price foreign keys & immutable snapshots on organization_subscriptions
--   6. Updated private.create_organization_subscription with authoritative SQL snapshots
--   7. Narrow super_admin / operator RPCs for plans & pricing with audit events
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extensions & Enums
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TYPE public.product_plan_status AS ENUM ('draft', 'published', 'archived');
CREATE TYPE public.billing_interval AS ENUM ('monthly', 'annual');
CREATE TYPE public.plan_price_status AS ENUM ('draft', 'published', 'retired');

-- -----------------------------------------------------------------------------
-- 2. Product Plans
-- -----------------------------------------------------------------------------
CREATE TABLE public.product_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.platform_products(id) ON DELETE RESTRICT,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  status public.product_plan_status NOT NULL DEFAULT 'draft'::public.product_plan_status,
  display_order integer NOT NULL DEFAULT 0,
  published_at timestamptz,
  archived_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_plans_product_code_unique UNIQUE (product_id, code),
  CONSTRAINT product_plans_id_product_unique UNIQUE (id, product_id),
  CONSTRAINT product_plans_code_format CHECK (
    code = lower(btrim(code))
    AND code ~ '^[a-z][a-z0-9_-]{1,47}$'
  ),
  CONSTRAINT product_plans_name_not_blank CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT product_plans_description_length CHECK (
    description IS NULL OR char_length(description) <= 2000
  ),
  CONSTRAINT product_plans_display_order_range CHECK (display_order >= 0 AND display_order <= 10000),
  CONSTRAINT product_plans_status_timestamps_coherent CHECK (
    (
      status = 'draft'::public.product_plan_status
      AND published_at IS NULL
      AND archived_at IS NULL
    )
    OR (
      status = 'published'::public.product_plan_status
      AND published_at IS NOT NULL
      AND archived_at IS NULL
    )
    OR (
      status = 'archived'::public.product_plan_status
      AND archived_at IS NOT NULL
      AND (published_at IS NULL OR archived_at >= published_at)
    )
  )
);

CREATE INDEX product_plans_product_status_order_idx
  ON public.product_plans (product_id, status, display_order ASC, created_at ASC);

ALTER TABLE public.product_plans ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.product_plans FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.product_plans TO authenticated;

CREATE TRIGGER product_plans_set_updated_at
  BEFORE UPDATE ON public.product_plans
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE FUNCTION private.guard_product_plan_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  product_row public.platform_products;
BEGIN
  SELECT *
  INTO product_row
  FROM public.platform_products AS pp
  WHERE pp.id = NEW.product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target catalog product not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF product_row.module_id = 'projects' THEN
      RAISE EXCEPTION 'Internal modules cannot define commercial plans'
        USING ERRCODE = 'P0001';
    END IF;

    IF product_row.status = 'retired'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Retired catalog products cannot create new plans'
        USING ERRCODE = 'P0001';
    END IF;

    IF NEW.status = 'archived'::public.product_plan_status THEN
      RAISE EXCEPTION 'Cannot create a new product plan directly in archived status'
        USING ERRCODE = 'P0001';
    END IF;

    IF NEW.status = 'published'::public.product_plan_status
      AND product_row.status <> 'published'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Plans can only be published for a published commercial product'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.code IS DISTINCT FROM OLD.code
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Product plan product_id, code, and creation metadata cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'archived'::public.product_plan_status THEN
    RAISE EXCEPTION 'Archived product plans cannot be modified or reactivated'
      USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status = 'published'::public.product_plan_status THEN
    IF NEW.status = 'draft'::public.product_plan_status THEN
      RAISE EXCEPTION 'Published product plans cannot revert to draft; archive instead'
        USING ERRCODE = 'P0001';
    END IF;

    IF NEW.name IS DISTINCT FROM OLD.name
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.display_order IS DISTINCT FROM OLD.display_order
      OR NEW.published_at IS DISTINCT FROM OLD.published_at THEN
      RAISE EXCEPTION 'Published product plan details cannot be mutated after publication'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.status = 'published'::public.product_plan_status
    AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF product_row.module_id = 'projects' THEN
      RAISE EXCEPTION 'Internal modules cannot publish commercial plans'
        USING ERRCODE = 'P0001';
    END IF;

    IF product_row.status <> 'published'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Plans can only be published when their parent catalog product is published'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_product_plan_changes()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER product_plans_guard_changes
  BEFORE INSERT OR UPDATE ON public.product_plans
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_product_plan_changes();

-- -----------------------------------------------------------------------------
-- 3. Versioned Plan Prices
-- -----------------------------------------------------------------------------
CREATE TABLE public.product_plan_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.product_plans(id) ON DELETE RESTRICT,
  billing_interval public.billing_interval NOT NULL,
  currency text NOT NULL,
  unit_amount_minor bigint NOT NULL,
  status public.plan_price_status NOT NULL DEFAULT 'draft'::public.plan_price_status,
  effective_from timestamptz,
  effective_until timestamptz,
  published_at timestamptz,
  retired_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_plan_prices_id_plan_unique UNIQUE (id, plan_id),
  CONSTRAINT product_plan_prices_currency_iso CHECK (
    currency = upper(btrim(currency))
    AND currency ~ '^[A-Z]{3}$'
  ),
  CONSTRAINT product_plan_prices_amount_non_negative CHECK (
    unit_amount_minor >= 0 AND unit_amount_minor <= 100000000000
  ),
  CONSTRAINT product_plan_prices_effective_window_valid CHECK (
    effective_until IS NULL OR (effective_from IS NOT NULL AND effective_until > effective_from)
  ),
  CONSTRAINT product_plan_prices_status_timestamps_coherent CHECK (
    (
      status = 'draft'::public.plan_price_status
      AND published_at IS NULL
      AND retired_at IS NULL
    )
    OR (
      status = 'published'::public.plan_price_status
      AND published_at IS NOT NULL
      AND effective_from IS NOT NULL
      AND retired_at IS NULL
    )
    OR (
      status = 'retired'::public.plan_price_status
      AND retired_at IS NOT NULL
      AND (published_at IS NULL OR retired_at >= published_at)
    )
  ),
  CONSTRAINT product_plan_prices_no_overlapping_published_period
    EXCLUDE USING gist (
      plan_id WITH =,
      billing_interval WITH =,
      currency WITH =,
      pg_catalog.tstzrange(
        effective_from,
        COALESCE(effective_until, 'infinity'::timestamptz),
        '[)'
      ) WITH &&
    )
    WHERE (status = 'published'::public.plan_price_status)
);

CREATE INDEX product_plan_prices_plan_status_idx
  ON public.product_plan_prices (plan_id, status, billing_interval, currency, created_at DESC);

ALTER TABLE public.product_plan_prices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.product_plan_prices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.product_plan_prices TO authenticated;

CREATE TRIGGER product_plan_prices_set_updated_at
  BEFORE UPDATE ON public.product_plan_prices
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE FUNCTION private.guard_product_plan_price_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  plan_row public.product_plans;
  product_row public.platform_products;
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

  -- Draft transitions: draft -> draft | published | retired.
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

CREATE TRIGGER product_plan_prices_guard_changes
  BEFORE INSERT OR UPDATE ON public.product_plan_prices
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_product_plan_price_changes();

-- -----------------------------------------------------------------------------
-- 4. Extend Organization Subscriptions with Plan & Snapshot Association
-- -----------------------------------------------------------------------------
ALTER TABLE public.organization_subscriptions
  ADD COLUMN IF NOT EXISTS plan_id uuid,
  ADD COLUMN IF NOT EXISTS plan_price_id uuid,
  ADD COLUMN IF NOT EXISTS plan_code_snapshot text,
  ADD COLUMN IF NOT EXISTS plan_name_snapshot text,
  ADD COLUMN IF NOT EXISTS billing_interval_snapshot public.billing_interval,
  ADD COLUMN IF NOT EXISTS currency_snapshot text,
  ADD COLUMN IF NOT EXISTS unit_amount_minor_snapshot bigint;

ALTER TABLE public.organization_subscriptions
  ADD CONSTRAINT org_sub_plan_product_fk
    FOREIGN KEY (plan_id, product_id)
    REFERENCES public.product_plans(id, product_id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT org_sub_plan_price_fk
    FOREIGN KEY (plan_price_id, plan_id)
    REFERENCES public.product_plan_prices(id, plan_id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT org_sub_plan_snapshot_coherent CHECK (
    (
      plan_id IS NULL
      AND plan_price_id IS NULL
      AND plan_code_snapshot IS NULL
      AND plan_name_snapshot IS NULL
      AND billing_interval_snapshot IS NULL
      AND currency_snapshot IS NULL
      AND unit_amount_minor_snapshot IS NULL
    )
    OR (
      plan_id IS NOT NULL
      AND plan_price_id IS NOT NULL
      AND plan_code_snapshot IS NOT NULL
      AND char_length(btrim(plan_code_snapshot)) BETWEEN 2 AND 48
      AND plan_name_snapshot IS NOT NULL
      AND char_length(btrim(plan_name_snapshot)) BETWEEN 1 AND 120
      AND billing_interval_snapshot IS NOT NULL
      AND currency_snapshot IS NOT NULL
      AND currency_snapshot ~ '^[A-Z]{3}$'
      AND unit_amount_minor_snapshot IS NOT NULL
      AND unit_amount_minor_snapshot >= 0
      AND unit_amount_minor_snapshot <= 100000000000
    )
  );

CREATE INDEX organization_subscriptions_plan_idx
  ON public.organization_subscriptions (plan_id)
  WHERE plan_id IS NOT NULL;

CREATE INDEX organization_subscriptions_plan_price_idx
  ON public.organization_subscriptions (plan_price_id)
  WHERE plan_price_id IS NOT NULL;

-- Customer RLS policies for plans & prices (placed after organization_subscriptions columns exist).
CREATE POLICY product_plans_select_customer
  ON public.product_plans
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      (
        status = 'published'::public.product_plan_status
        AND EXISTS (
          SELECT 1
          FROM public.platform_products AS pp
          WHERE pp.id = product_plans.product_id
            AND pp.status = 'published'::public.catalog_product_status
        )
      )
      OR EXISTS (
        SELECT 1
        FROM public.organization_subscriptions AS os
        WHERE os.plan_id = product_plans.id
          AND private.is_organization_member(os.organization_id)
      )
    )
  );

CREATE POLICY product_plan_prices_select_customer
  ON public.product_plan_prices
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND (
      (
        status = 'published'::public.plan_price_status
        AND EXISTS (
          SELECT 1
          FROM public.product_plans AS pl
          INNER JOIN public.platform_products AS pp ON pp.id = pl.product_id
          WHERE pl.id = product_plan_prices.plan_id
            AND pl.status = 'published'::public.product_plan_status
            AND pp.status = 'published'::public.catalog_product_status
        )
      )
      OR EXISTS (
        SELECT 1
        FROM public.organization_subscriptions AS os
        WHERE os.plan_price_id = product_plan_prices.id
          AND private.is_organization_member(os.organization_id)
      )
    )
  );

-- Update subscription guard trigger to enforce plan/price eligibility & snapshot immutability.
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
BEGIN
  IF TG_OP = 'INSERT' THEN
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
    END IF;

    RETURN NEW;
  END IF;

  -- Immutable identity, provenance, plan linkage, and commercial snapshots.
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

-- Replace 9-arg private.create_organization_subscription cleanly with 11-arg version
-- (trailing p_plan_id and p_plan_price_id default to NULL for legacy call compatibility).
DROP FUNCTION private.create_organization_subscription(
  uuid,
  uuid,
  public.subscription_status,
  uuid,
  public.subscription_actor_type,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb
);

CREATE FUNCTION private.create_organization_subscription(
  p_organization_id uuid,
  p_product_id uuid,
  p_initial_status public.subscription_status DEFAULT 'pending'::public.subscription_status,
  p_actor_user_id uuid DEFAULT NULL,
  p_actor_type public.subscription_actor_type DEFAULT 'system'::public.subscription_actor_type,
  p_period_starts_at timestamptz DEFAULT NULL,
  p_period_ends_at timestamptz DEFAULT NULL,
  p_trial_ends_at timestamptz DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_plan_id uuid DEFAULT NULL,
  p_plan_price_id uuid DEFAULT NULL
)
RETURNS public.organization_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor_user_id uuid;
  v_metadata jsonb := COALESCE(p_metadata, '{}'::jsonb);
  v_event_metadata jsonb;
  v_started_at timestamptz := NULL;
  v_trial_starts_at timestamptz := NULL;
  v_trial_ends_at timestamptz := p_trial_ends_at;
  v_period_starts_at timestamptz := p_period_starts_at;
  v_period_ends_at timestamptz := p_period_ends_at;
  v_plan public.product_plans;
  v_price public.product_plan_prices;
  v_plan_code_snapshot text := NULL;
  v_plan_name_snapshot text := NULL;
  v_billing_interval_snapshot public.billing_interval := NULL;
  v_currency_snapshot text := NULL;
  v_unit_amount_minor_snapshot bigint := NULL;
  v_event_type text;
  v_created public.organization_subscriptions;
BEGIN
  IF p_initial_status NOT IN (
    'pending'::public.subscription_status,
    'trialing'::public.subscription_status,
    'active'::public.subscription_status
  ) THEN
    RAISE EXCEPTION 'Initial subscription status must be pending, trialing, or active'
      USING ERRCODE = 'P0001';
  END IF;

  IF (p_plan_id IS NULL) IS DISTINCT FROM (p_plan_price_id IS NULL) THEN
    RAISE EXCEPTION 'Both plan_id and plan_price_id must be provided together'
      USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_valid_subscription_event_metadata(v_metadata) THEN
    RAISE EXCEPTION 'Subscription event metadata failed shape, size, or sensitive-key validation'
      USING ERRCODE = '22023';
  END IF;

  v_actor_user_id := private.resolve_and_verify_subscription_actor(
    p_organization_id,
    p_actor_user_id,
    p_actor_type
  );

  v_event_metadata := v_metadata;

  IF p_plan_id IS NOT NULL THEN
    SELECT *
    INTO v_plan
    FROM public.product_plans AS pl
    WHERE pl.id = p_plan_id
    FOR SHARE;

    IF NOT FOUND OR v_plan.product_id IS DISTINCT FROM p_product_id THEN
      RAISE EXCEPTION 'Subscriptions require a published plan belonging to the target product'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_plan.status <> 'published'::public.product_plan_status THEN
      RAISE EXCEPTION 'Subscriptions require a published plan belonging to the target product'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_price
    FROM public.product_plan_prices AS pr
    WHERE pr.id = p_plan_price_id
      AND pr.plan_id = v_plan.id
    FOR SHARE;

    IF NOT FOUND OR v_price.status <> 'published'::public.plan_price_status THEN
      RAISE EXCEPTION 'Subscriptions require a published price belonging to the selected plan'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_price.effective_from > v_now
      OR (v_price.effective_until IS NOT NULL AND v_price.effective_until <= v_now) THEN
      RAISE EXCEPTION 'Selected plan price is outside its effective period'
        USING ERRCODE = 'P0001';
    END IF;

    v_plan_code_snapshot := v_plan.code;
    v_plan_name_snapshot := v_plan.name;
    v_billing_interval_snapshot := v_price.billing_interval;
    v_currency_snapshot := v_price.currency;
    v_unit_amount_minor_snapshot := v_price.unit_amount_minor;

    v_event_metadata := v_metadata || pg_catalog.jsonb_build_object(
      'plan_code', v_plan_code_snapshot,
      'billing_interval', v_billing_interval_snapshot::text,
      'currency', v_currency_snapshot,
      'unit_amount_minor', v_unit_amount_minor_snapshot
    );

    IF NOT private.is_valid_subscription_event_metadata(v_event_metadata) THEN
      RAISE EXCEPTION 'Combined subscription event metadata exceeds limits'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_initial_status = 'trialing'::public.subscription_status THEN
    v_started_at := v_now;
    v_trial_starts_at := v_now;
    v_trial_ends_at := COALESCE(p_trial_ends_at, v_now + interval '14 days');
    v_event_type := 'subscription.trial_started';
  ELSIF p_initial_status = 'active'::public.subscription_status THEN
    v_started_at := v_now;
    v_period_starts_at := COALESCE(p_period_starts_at, v_now);
    v_period_ends_at := COALESCE(p_period_ends_at, v_period_starts_at + interval '30 days');
    v_event_type := 'subscription.activated';
  ELSE
    v_event_type := 'subscription.created';
  END IF;

  INSERT INTO public.organization_subscriptions (
    organization_id,
    product_id,
    status,
    started_at,
    trial_starts_at,
    trial_ends_at,
    current_period_starts_at,
    current_period_ends_at,
    cancel_requested_at,
    canceled_at,
    created_by,
    plan_id,
    plan_price_id,
    plan_code_snapshot,
    plan_name_snapshot,
    billing_interval_snapshot,
    currency_snapshot,
    unit_amount_minor_snapshot
  )
  VALUES (
    p_organization_id,
    p_product_id,
    p_initial_status,
    v_started_at,
    v_trial_starts_at,
    v_trial_ends_at,
    v_period_starts_at,
    v_period_ends_at,
    NULL,
    NULL,
    v_actor_user_id,
    p_plan_id,
    p_plan_price_id,
    v_plan_code_snapshot,
    v_plan_name_snapshot,
    v_billing_interval_snapshot,
    v_currency_snapshot,
    v_unit_amount_minor_snapshot
  )
  RETURNING * INTO v_created;

  INSERT INTO public.organization_subscription_events (
    subscription_id,
    organization_id,
    event_type,
    previous_status,
    new_status,
    actor_user_id,
    actor_type,
    metadata
  )
  VALUES (
    v_created.id,
    v_created.organization_id,
    v_event_type,
    NULL,
    v_created.status,
    v_actor_user_id,
    p_actor_type,
    v_event_metadata
  );

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION private.create_organization_subscription(
  uuid,
  uuid,
  public.subscription_status,
  uuid,
  public.subscription_actor_type,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb,
  uuid,
  uuid
) FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Scoped Platform Admin RPCs for Plans & Pricing (Audited, Never Client Direct)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_product_plans(
  p_product_id uuid DEFAULT NULL
)
RETURNS SETOF public.product_plans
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
  SELECT *
  FROM public.product_plans AS pl
  WHERE p_product_id IS NULL OR pl.product_id = p_product_id
  ORDER BY pl.product_id ASC, pl.display_order ASC, pl.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_product_plans(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_product_plans(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_product_plan_prices(
  p_plan_id uuid DEFAULT NULL
)
RETURNS SETOF public.product_plan_prices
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
  SELECT *
  FROM public.product_plan_prices AS pr
  WHERE p_plan_id IS NULL OR pr.plan_id = p_plan_id
  ORDER BY pr.plan_id ASC, pr.billing_interval ASC, pr.currency ASC, pr.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_product_plan_prices(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_product_plan_prices(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_create_product_plan(
  p_product_id uuid,
  p_code text,
  p_name text,
  p_description text DEFAULT NULL,
  p_display_order integer DEFAULT 0
)
RETURNS public.product_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_created public.product_plans;
BEGIN
  IF v_actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to create product plans'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.product_plans (
    product_id,
    code,
    name,
    description,
    status,
    display_order,
    created_by
  )
  VALUES (
    p_product_id,
    lower(btrim(COALESCE(p_code, ''))),
    btrim(COALESCE(p_name, '')),
    NULLIF(btrim(COALESCE(p_description, '')), ''),
    'draft'::public.product_plan_status,
    COALESCE(p_display_order, 0),
    v_actor_id
  )
  RETURNING * INTO v_created;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    'plan.created',
    'product_plan',
    v_created.id::text,
    pg_catalog.jsonb_build_object(
      'product_id', v_created.product_id::text,
      'code', v_created.code,
      'status', v_created.status::text
    )
  );

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_product_plan(uuid, text, text, text, integer)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_product_plan(uuid, text, text, text, integer)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_draft_product_plan(
  p_plan_id uuid,
  p_name text,
  p_description text DEFAULT NULL,
  p_display_order integer DEFAULT 0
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
BEGIN
  IF v_actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to edit draft product plans'
      USING ERRCODE = '42501';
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

  UPDATE public.product_plans
  SET
    name = btrim(COALESCE(p_name, '')),
    description = NULLIF(btrim(COALESCE(p_description, '')), ''),
    display_order = COALESCE(p_display_order, 0)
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
      'status', v_updated.status::text
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_draft_product_plan(uuid, text, text, integer)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_draft_product_plan(uuid, text, text, integer)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_transition_product_plan_status(
  p_plan_id uuid,
  p_target_status public.product_plan_status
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
  v_now timestamptz := now();
  v_audit_action text;
BEGIN
  IF v_actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to transition product plans'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_status NOT IN (
    'published'::public.product_plan_status,
    'archived'::public.product_plan_status
  ) THEN
    RAISE EXCEPTION 'Product plans can only transition to published or archived'
      USING ERRCODE = 'P0001';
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

  UPDATE public.product_plans
  SET
    status = p_target_status,
    published_at = CASE
      WHEN p_target_status = 'published'::public.product_plan_status THEN COALESCE(v_existing.published_at, v_now)
      ELSE v_existing.published_at
    END,
    archived_at = CASE
      WHEN p_target_status = 'archived'::public.product_plan_status THEN v_now
      ELSE v_existing.archived_at
    END
  WHERE id = v_existing.id
  RETURNING * INTO v_updated;

  v_audit_action := CASE
    WHEN p_target_status = 'published'::public.product_plan_status THEN 'plan.published'
    ELSE 'plan.archived'
  END;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    v_audit_action,
    'product_plan',
    v_updated.id::text,
    pg_catalog.jsonb_build_object(
      'product_id', v_updated.product_id::text,
      'code', v_updated.code,
      'previous_status', v_existing.status::text,
      'status', v_updated.status::text
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_transition_product_plan_status(uuid, public.product_plan_status)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_transition_product_plan_status(uuid, public.product_plan_status)
  TO authenticated;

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
  v_created public.product_plan_prices;
BEGIN
  IF v_actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to create product plan prices'
      USING ERRCODE = '42501';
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
    upper(btrim(COALESCE(p_currency, ''))),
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

CREATE OR REPLACE FUNCTION public.admin_publish_product_plan_price(
  p_price_id uuid,
  p_effective_from timestamptz DEFAULT NULL
)
RETURNS public.product_plan_prices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_existing public.product_plan_prices;
  v_updated public.product_plan_prices;
  v_now timestamptz := now();
BEGIN
  IF v_actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to publish product plan prices'
      USING ERRCODE = '42501';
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
    RAISE EXCEPTION 'Only draft plan prices can be published'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.product_plan_prices
  SET
    status = 'published'::public.plan_price_status,
    effective_from = COALESCE(p_effective_from, v_existing.effective_from, v_now),
    published_at = v_now
  WHERE id = v_existing.id
  RETURNING * INTO v_updated;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    'plan_price.published',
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

REVOKE ALL ON FUNCTION public.admin_publish_product_plan_price(uuid, timestamptz)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_publish_product_plan_price(uuid, timestamptz)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_retire_product_plan_price(
  p_price_id uuid
)
RETURNS public.product_plan_prices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_existing public.product_plan_prices;
  v_updated public.product_plan_prices;
  v_now timestamptz := now();
BEGIN
  IF v_actor_id IS NULL OR NOT private.is_active_platform_admin(
    ARRAY['super_admin']::public.platform_admin_role[]
  ) THEN
    RAISE EXCEPTION 'super_admin role required to retire product plan prices'
      USING ERRCODE = '42501';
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

  IF v_existing.status = 'retired'::public.plan_price_status THEN
    RAISE EXCEPTION 'Plan price is already retired'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.product_plan_prices
  SET
    status = 'retired'::public.plan_price_status,
    retired_at = v_now
  WHERE id = v_existing.id
  RETURNING * INTO v_updated;

  PERFORM private.record_platform_audit_event(
    v_actor_id,
    'plan_price.retired',
    'product_plan_price',
    v_updated.id::text,
    pg_catalog.jsonb_build_object(
      'plan_id', v_updated.plan_id::text,
      'billing_interval', v_updated.billing_interval::text,
      'currency', v_updated.currency,
      'unit_amount_minor', v_updated.unit_amount_minor,
      'previous_status', v_existing.status::text,
      'status', v_updated.status::text
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_retire_product_plan_price(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_retire_product_plan_price(uuid)
  TO authenticated;
