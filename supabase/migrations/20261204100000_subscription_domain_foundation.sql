-- =============================================================================
-- Milestone 04.1 — Subscription Domain Model
-- =============================================================================
-- Forward-only additive migration establishing:
--   - public.subscription_status enum
--   - public.subscription_actor_type enum
--   - public.organization_subscriptions (organization-owned commercial ledger)
--   - public.organization_subscription_events (append-only lifecycle history)
--   - Product eligibility, timestamp coherence, and transition guard triggers
--   - Least-privilege RLS (read-only client SELECT for org members)
--   - Private atomic lifecycle operations (no auto-sync to product access)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.subscription_status AS ENUM (
  'pending',
  'trialing',
  'active',
  'past_due',
  'suspended',
  'canceled',
  'expired'
);

CREATE TYPE public.subscription_actor_type AS ENUM (
  'organization_member',
  'platform_admin',
  'system'
);

-- -----------------------------------------------------------------------------
-- 2. Organization Subscriptions
-- -----------------------------------------------------------------------------
CREATE TABLE public.organization_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.platform_products(id) ON DELETE RESTRICT,
  status public.subscription_status NOT NULL DEFAULT 'pending'::public.subscription_status,
  started_at timestamptz,
  trial_starts_at timestamptz,
  trial_ends_at timestamptz,
  current_period_starts_at timestamptz,
  current_period_ends_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  canceled_at timestamptz,
  ended_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_sub_trial_bounds_valid CHECK (
    (trial_starts_at IS NULL AND trial_ends_at IS NULL)
    OR (trial_starts_at IS NOT NULL AND (trial_ends_at IS NULL OR trial_ends_at >= trial_starts_at))
  ),
  CONSTRAINT org_sub_period_bounds_valid CHECK (
    (current_period_starts_at IS NULL AND current_period_ends_at IS NULL)
    OR (
      current_period_starts_at IS NOT NULL
      AND current_period_ends_at IS NOT NULL
      AND current_period_ends_at >= current_period_starts_at
    )
  ),
  CONSTRAINT org_sub_end_after_start CHECK (
    started_at IS NULL OR ended_at IS NULL OR ended_at >= started_at
  ),
  CONSTRAINT org_sub_cancel_at_period_end_coherent CHECK (
    NOT cancel_at_period_end OR canceled_at IS NOT NULL
  ),
  CONSTRAINT org_sub_canceled_requires_timestamps CHECK (
    status <> 'canceled'::public.subscription_status
    OR (canceled_at IS NOT NULL AND ended_at IS NOT NULL)
  ),
  CONSTRAINT org_sub_terminal_ended_at_coherent CHECK (
    (
      status IN ('canceled'::public.subscription_status, 'expired'::public.subscription_status)
      AND ended_at IS NOT NULL
    )
    OR (
      status NOT IN ('canceled'::public.subscription_status, 'expired'::public.subscription_status)
      AND ended_at IS NULL
    )
  ),
  CONSTRAINT org_sub_trialing_requires_timestamps CHECK (
    status <> 'trialing'::public.subscription_status
    OR (started_at IS NOT NULL AND trial_starts_at IS NOT NULL)
  ),
  CONSTRAINT org_sub_active_requires_timestamps CHECK (
    status <> 'active'::public.subscription_status
    OR (
      started_at IS NOT NULL
      AND current_period_starts_at IS NOT NULL
      AND current_period_ends_at IS NOT NULL
    )
  ),
  CONSTRAINT org_sub_paused_requires_started_at CHECK (
    status NOT IN ('past_due'::public.subscription_status, 'suspended'::public.subscription_status)
    OR started_at IS NOT NULL
  )
);

-- Allow historical canceled/expired rows per (organization_id, product_id)
-- while preventing multiple simultaneous open subscriptions to the same product.
CREATE UNIQUE INDEX organization_subscriptions_one_open_per_org_product_idx
  ON public.organization_subscriptions (organization_id, product_id)
  WHERE status IN (
    'pending'::public.subscription_status,
    'trialing'::public.subscription_status,
    'active'::public.subscription_status,
    'past_due'::public.subscription_status,
    'suspended'::public.subscription_status
  );

CREATE INDEX organization_subscriptions_org_status_idx
  ON public.organization_subscriptions (organization_id, status, created_at DESC, id DESC);

CREATE INDEX organization_subscriptions_product_status_idx
  ON public.organization_subscriptions (product_id, status);

CREATE INDEX organization_subscriptions_period_ends_idx
  ON public.organization_subscriptions (status, current_period_ends_at)
  WHERE current_period_ends_at IS NOT NULL;

ALTER TABLE public.organization_subscriptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.organization_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.organization_subscriptions TO authenticated;

CREATE TRIGGER organization_subscriptions_set_updated_at
  BEFORE UPDATE ON public.organization_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE FUNCTION private.guard_organization_subscription_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  product_row public.platform_products;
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

    RETURN NEW;
  END IF;

  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.product_id IS DISTINCT FROM OLD.product_id THEN
    RAISE EXCEPTION 'Subscription organization_id and product_id cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN (
      'canceled'::public.subscription_status,
      'expired'::public.subscription_status
    ) THEN
      RAISE EXCEPTION 'Terminal subscription status (%) cannot transition to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    END IF;

    IF OLD.status = 'pending'::public.subscription_status
      AND NEW.status NOT IN (
        'trialing'::public.subscription_status,
        'active'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    END IF;

    IF OLD.status = 'suspended'::public.subscription_status
      AND NEW.status NOT IN (
        'active'::public.subscription_status,
        'canceled'::public.subscription_status,
        'expired'::public.subscription_status
      ) THEN
      RAISE EXCEPTION 'Invalid subscription transition from % to %', OLD.status, NEW.status
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_organization_subscription_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organization_subscriptions_guard_changes
  BEFORE INSERT OR UPDATE ON public.organization_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_organization_subscription_changes();

CREATE POLICY organization_subscriptions_select_member
  ON public.organization_subscriptions
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND private.is_organization_member(organization_id)
  );

-- -----------------------------------------------------------------------------
-- 3. Append-Only Subscription Event History
-- -----------------------------------------------------------------------------
CREATE TABLE public.organization_subscription_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.organization_subscriptions(id) ON DELETE RESTRICT,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  previous_status public.subscription_status,
  new_status public.subscription_status,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_type public.subscription_actor_type NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_sub_event_type_format CHECK (
    char_length(btrim(event_type)) BETWEEN 3 AND 80
    AND btrim(event_type) ~ '^subscription\.[a-z0-9_]+$'
  ),
  CONSTRAINT org_sub_event_metadata_object CHECK (
    jsonb_typeof(metadata) = 'object'
    AND pg_column_size(metadata) <= 4096
  )
);

CREATE INDEX organization_subscription_events_subscription_idx
  ON public.organization_subscription_events (subscription_id, created_at DESC, id DESC);

CREATE INDEX organization_subscription_events_org_idx
  ON public.organization_subscription_events (organization_id, created_at DESC, id DESC);

ALTER TABLE public.organization_subscription_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.organization_subscription_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.organization_subscription_events TO authenticated;

CREATE OR REPLACE FUNCTION private.verify_subscription_event_parent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.verify_subscription_event_parent() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organization_subscription_events_verify_parent
  BEFORE INSERT ON public.organization_subscription_events
  FOR EACH ROW
  EXECUTE FUNCTION private.verify_subscription_event_parent();

CREATE OR REPLACE FUNCTION private.block_subscription_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Subscription events are append-only and cannot be modified or deleted'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION private.block_subscription_event_mutation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organization_subscription_events_immutable
  BEFORE UPDATE OR DELETE ON public.organization_subscription_events
  FOR EACH ROW
  EXECUTE FUNCTION private.block_subscription_event_mutation();

CREATE POLICY organization_subscription_events_select_member
  ON public.organization_subscription_events
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND private.is_organization_member(organization_id)
  );

-- -----------------------------------------------------------------------------
-- 4. Private Atomic Subscription Lifecycle Operations
-- -----------------------------------------------------------------------------
-- Never exposed to anon or authenticated clients in Milestone 04.1.
-- Never automatically mutates public.organization_product_access.

CREATE OR REPLACE FUNCTION private.create_organization_subscription(
  p_organization_id uuid,
  p_product_id uuid,
  p_initial_status public.subscription_status DEFAULT 'pending'::public.subscription_status,
  p_actor_user_id uuid DEFAULT NULL,
  p_actor_type public.subscription_actor_type DEFAULT 'system'::public.subscription_actor_type,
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
  v_now timestamptz := now();
  v_started_at timestamptz := NULL;
  v_trial_starts_at timestamptz := NULL;
  v_trial_ends_at timestamptz := p_trial_ends_at;
  v_period_starts_at timestamptz := p_period_starts_at;
  v_period_ends_at timestamptz := p_period_ends_at;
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
    created_by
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
    p_actor_user_id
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
    p_actor_user_id,
    p_actor_type,
    COALESCE(p_metadata, '{}'::jsonb)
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
  jsonb
) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.transition_organization_subscription(
  p_subscription_id uuid,
  p_operation text,
  p_actor_user_id uuid DEFAULT NULL,
  p_actor_type public.subscription_actor_type DEFAULT 'system'::public.subscription_actor_type,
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
  v_now timestamptz := now();
  v_current public.organization_subscriptions;
  v_updated public.organization_subscriptions;
  v_next_status public.subscription_status;
  v_started_at timestamptz;
  v_trial_starts_at timestamptz;
  v_trial_ends_at timestamptz;
  v_period_starts_at timestamptz;
  v_period_ends_at timestamptz;
  v_cancel_at_period_end boolean;
  v_canceled_at timestamptz;
  v_ended_at timestamptz;
  v_event_type text;
BEGIN
  SELECT *
  INTO v_current
  FROM public.organization_subscriptions AS s
  WHERE s.id = p_subscription_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization subscription not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_current.status IN (
    'canceled'::public.subscription_status,
    'expired'::public.subscription_status
  ) THEN
    RAISE EXCEPTION 'Terminal subscriptions cannot transition cleanly'
      USING ERRCODE = 'P0001';
  END IF;

  v_started_at := v_current.started_at;
  v_trial_starts_at := v_current.trial_starts_at;
  v_trial_ends_at := v_current.trial_ends_at;
  v_period_starts_at := v_current.current_period_starts_at;
  v_period_ends_at := v_current.current_period_ends_at;
  v_cancel_at_period_end := v_current.cancel_at_period_end;
  v_canceled_at := v_current.canceled_at;
  v_ended_at := v_current.ended_at;

  IF p_operation = 'start_trial' THEN
    IF v_current.status <> 'pending'::public.subscription_status THEN
      RAISE EXCEPTION 'Only pending subscriptions can start a trial'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := 'trialing'::public.subscription_status;
    v_started_at := COALESCE(v_started_at, v_now);
    v_trial_starts_at := v_now;
    v_trial_ends_at := COALESCE(p_trial_ends_at, v_now + interval '14 days');
    v_event_type := 'subscription.trial_started';

  ELSIF p_operation = 'activate' THEN
    IF v_current.status NOT IN (
      'pending'::public.subscription_status,
      'trialing'::public.subscription_status,
      'past_due'::public.subscription_status,
      'suspended'::public.subscription_status
    ) THEN
      RAISE EXCEPTION 'Cannot activate subscription from status %', v_current.status
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := 'active'::public.subscription_status;
    v_started_at := COALESCE(v_started_at, v_now);
    v_period_starts_at := COALESCE(p_period_starts_at, v_current.current_period_starts_at, v_now);
    v_period_ends_at := COALESCE(
      p_period_ends_at,
      v_current.current_period_ends_at,
      v_period_starts_at + interval '30 days'
    );
    v_cancel_at_period_end := false;
    v_canceled_at := NULL;
    v_event_type := CASE
      WHEN v_current.status IN (
        'past_due'::public.subscription_status,
        'suspended'::public.subscription_status
      ) THEN 'subscription.resumed'
      ELSE 'subscription.activated'
    END;

  ELSIF p_operation = 'mark_past_due' THEN
    IF v_current.status NOT IN (
      'trialing'::public.subscription_status,
      'active'::public.subscription_status
    ) THEN
      RAISE EXCEPTION 'Only trialing or active subscriptions can become past_due'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := 'past_due'::public.subscription_status;
    v_event_type := 'subscription.past_due';

  ELSIF p_operation = 'suspend' THEN
    IF v_current.status NOT IN (
      'trialing'::public.subscription_status,
      'active'::public.subscription_status,
      'past_due'::public.subscription_status
    ) THEN
      RAISE EXCEPTION 'Cannot suspend subscription from status %', v_current.status
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := 'suspended'::public.subscription_status;
    v_event_type := 'subscription.suspended';

  ELSIF p_operation = 'schedule_cancel' THEN
    IF v_current.status NOT IN (
      'trialing'::public.subscription_status,
      'active'::public.subscription_status,
      'past_due'::public.subscription_status
    ) THEN
      RAISE EXCEPTION 'Cannot schedule cancellation from status %', v_current.status
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := v_current.status;
    v_cancel_at_period_end := true;
    v_canceled_at := COALESCE(v_canceled_at, v_now);
    v_event_type := 'subscription.cancel_scheduled';

  ELSIF p_operation = 'revert_cancel' THEN
    IF NOT v_current.cancel_at_period_end THEN
      RAISE EXCEPTION 'Subscription does not have a pending cancellation to revert'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := v_current.status;
    v_cancel_at_period_end := false;
    v_canceled_at := NULL;
    v_event_type := 'subscription.cancel_reverted';

  ELSIF p_operation IN ('cancel_immediately', 'finalize_cancel') THEN
    v_next_status := 'canceled'::public.subscription_status;
    v_cancel_at_period_end := false;
    v_canceled_at := COALESCE(v_canceled_at, v_now);
    v_ended_at := v_now;
    v_event_type := 'subscription.canceled';

  ELSIF p_operation = 'expire' THEN
    v_next_status := 'expired'::public.subscription_status;
    v_cancel_at_period_end := false;
    v_ended_at := v_now;
    v_event_type := 'subscription.expired';

  ELSE
    RAISE EXCEPTION 'Unsupported subscription transition operation: %', p_operation
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.organization_subscriptions
  SET
    status = v_next_status,
    started_at = v_started_at,
    trial_starts_at = v_trial_starts_at,
    trial_ends_at = v_trial_ends_at,
    current_period_starts_at = v_period_starts_at,
    current_period_ends_at = v_period_ends_at,
    cancel_at_period_end = v_cancel_at_period_end,
    canceled_at = v_canceled_at,
    ended_at = v_ended_at
  WHERE id = v_current.id
  RETURNING * INTO v_updated;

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
    v_updated.id,
    v_updated.organization_id,
    v_event_type,
    v_current.status,
    v_updated.status,
    p_actor_user_id,
    p_actor_type,
    COALESCE(p_metadata, '{}'::jsonb)
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION private.transition_organization_subscription(
  uuid,
  text,
  uuid,
  public.subscription_actor_type,
  timestamptz,
  timestamptz,
  timestamptz,
  jsonb
) FROM PUBLIC, anon, authenticated;
