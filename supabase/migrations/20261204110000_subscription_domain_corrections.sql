-- =============================================================================
-- Milestone 04.1 — Subscription Domain Source Review Corrections
-- =============================================================================
-- Forward-only additive migration correcting:
--   1. Dedicated cancel_requested_at timestamp separating cancellation request
--      from actual cancellation (canceled_at) while preserving historical rows.
--   2. Complete PostgreSQL lifecycle transition matrix and strict same-status
--      guard in private.guard_organization_subscription_changes().
--   3. DB-boundary event metadata shape, size, and sensitive-key validation.
--   4. Verified actor attribution and authorization checks inside private
--      lifecycle functions (still revoked from PUBLIC, anon, authenticated).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Cancellation Request vs. Actual Cancellation Timestamps
-- -----------------------------------------------------------------------------
ALTER TABLE public.organization_subscriptions
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz;

-- Migrate any open pre-correction scheduled-cancellation rows non-destructively:
-- move legacy canceled_at -> cancel_requested_at without rewriting historical
-- canceled or expired records.
ALTER TABLE public.organization_subscriptions
  DISABLE TRIGGER organization_subscriptions_guard_changes;

UPDATE public.organization_subscriptions
SET
  cancel_requested_at = COALESCE(cancel_requested_at, canceled_at, updated_at),
  canceled_at = NULL
WHERE cancel_at_period_end = true
  AND status IN (
    'trialing'::public.subscription_status,
    'active'::public.subscription_status,
    'past_due'::public.subscription_status
  );

ALTER TABLE public.organization_subscriptions
  ENABLE TRIGGER organization_subscriptions_guard_changes;

ALTER TABLE public.organization_subscriptions
  DROP CONSTRAINT IF EXISTS org_sub_cancel_at_period_end_coherent,
  DROP CONSTRAINT IF EXISTS org_sub_canceled_requires_timestamps;

ALTER TABLE public.organization_subscriptions
  ADD CONSTRAINT org_sub_cancel_at_period_end_coherent CHECK (
    NOT cancel_at_period_end
    OR (
      cancel_requested_at IS NOT NULL
      AND canceled_at IS NULL
      AND status IN (
        'trialing'::public.subscription_status,
        'active'::public.subscription_status,
        'past_due'::public.subscription_status
      )
    )
  ),
  ADD CONSTRAINT org_sub_canceled_requires_timestamps CHECK (
    (status <> 'canceled'::public.subscription_status AND canceled_at IS NULL)
    OR (
      status = 'canceled'::public.subscription_status
      AND canceled_at IS NOT NULL
      AND ended_at IS NOT NULL
    )
  ),
  ADD CONSTRAINT org_sub_open_cancel_request_coherent CHECK (
    status IN (
      'canceled'::public.subscription_status,
      'expired'::public.subscription_status
    )
    OR (cancel_at_period_end = false AND cancel_requested_at IS NULL)
    OR (cancel_at_period_end = true AND cancel_requested_at IS NOT NULL)
  ),
  ADD CONSTRAINT org_sub_cancel_request_after_start CHECK (
    started_at IS NULL OR cancel_requested_at IS NULL OR cancel_requested_at >= started_at
  ),
  ADD CONSTRAINT org_sub_canceled_after_request CHECK (
    cancel_requested_at IS NULL OR canceled_at IS NULL OR canceled_at >= cancel_requested_at
  ),
  ADD CONSTRAINT org_sub_ended_after_cancel_request CHECK (
    cancel_requested_at IS NULL OR ended_at IS NULL OR ended_at >= cancel_requested_at
  );

-- -----------------------------------------------------------------------------
-- 2. Complete Lifecycle Transition & Same-Status Guard
-- -----------------------------------------------------------------------------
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

    -- Baseline DB safeguard preventing internal 'projects' module from holding a subscription.
    -- Complete static module registry checks (installed, enabled, commercial) live in application domain code.
    IF product_row.module_id = 'projects' THEN
      RAISE EXCEPTION 'Internal modules cannot hold commercial subscriptions'
        USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
  END IF;

  -- Immutable identity & provenance columns may never be modified on update.
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Subscription organization_id, product_id, and creation metadata cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  -- Terminal states cannot transition or be mutated.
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

  -- Same-status updates are strictly restricted to cancellation scheduling / reverting
  -- on trialing, active, or past_due subscriptions without altering other lifecycle timestamps.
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

REVOKE ALL ON FUNCTION private.guard_organization_subscription_changes() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. DB-Boundary Event Metadata Validation & Sensitive Key Prevention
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
  v_normalized_key text;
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

    v_normalized_key := pg_catalog.lower(v_entry.key);
    IF v_normalized_key IN ('email', 'phone', 'address', 'ssn', 'passwd', 'jwt', 'bearer')
      OR v_normalized_key ~ '(password|secret|token|api_key|apikey|service_role|cookie|allowlist|private_key|authorization|credential)' THEN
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

REVOKE ALL ON FUNCTION private.is_valid_subscription_event_metadata(jsonb) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.organization_subscription_events
  DROP CONSTRAINT IF EXISTS org_sub_event_metadata_object,
  ADD CONSTRAINT org_sub_event_metadata_valid CHECK (
    private.is_valid_subscription_event_metadata(metadata)
  );

-- -----------------------------------------------------------------------------
-- 4. Trusted Actor Verification & Event Integrity
-- -----------------------------------------------------------------------------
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
  v_effective_actor_id uuid;
BEGIN
  IF p_actor_type IS NULL THEN
    RAISE EXCEPTION 'Subscription actor type is required'
      USING ERRCODE = '22023';
  END IF;

  IF v_auth_uid IS NOT NULL THEN
    IF p_actor_type = 'system'::public.subscription_actor_type THEN
      RAISE EXCEPTION 'Authenticated session context cannot assert system actor attribution'
        USING ERRCODE = '42501';
    END IF;

    IF p_actor_user_id IS NOT NULL AND p_actor_user_id IS DISTINCT FROM v_auth_uid THEN
      RAISE EXCEPTION 'Actor identity mismatch with authenticated session'
        USING ERRCODE = '42501';
    END IF;

    v_effective_actor_id := v_auth_uid;
  ELSE
    v_effective_actor_id := p_actor_user_id;
  END IF;

  IF p_actor_type = 'system'::public.subscription_actor_type THEN
    IF v_effective_actor_id IS NOT NULL THEN
      RAISE EXCEPTION 'System subscription actions must not attribute a user actor_user_id'
        USING ERRCODE = '42501';
    END IF;
    RETURN NULL;
  END IF;

  IF v_effective_actor_id IS NULL THEN
    RAISE EXCEPTION 'Actor user identity is required for actor type %', p_actor_type
      USING ERRCODE = '42501';
  END IF;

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
) FROM PUBLIC, anon, authenticated;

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

  IF NEW.actor_type = 'system'::public.subscription_actor_type AND NEW.actor_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'System subscription events cannot set actor_user_id'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.actor_type IN (
    'organization_member'::public.subscription_actor_type,
    'platform_admin'::public.subscription_actor_type
  ) AND NEW.actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Non-system subscription events require actor_user_id'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.verify_subscription_event_parent() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Hardened Private Atomic Subscription Operations (Never Public RPCs)
-- -----------------------------------------------------------------------------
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
  v_actor_user_id uuid;
  v_metadata jsonb := COALESCE(p_metadata, '{}'::jsonb);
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

  IF NOT private.is_valid_subscription_event_metadata(v_metadata) THEN
    RAISE EXCEPTION 'Subscription event metadata failed shape, size, or sensitive-key validation'
      USING ERRCODE = '22023';
  END IF;

  v_actor_user_id := private.resolve_and_verify_subscription_actor(
    p_organization_id,
    p_actor_user_id,
    p_actor_type
  );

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
    NULL,
    NULL,
    v_actor_user_id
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
    v_metadata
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
  v_actor_user_id uuid;
  v_metadata jsonb := COALESCE(p_metadata, '{}'::jsonb);
  v_current public.organization_subscriptions;
  v_updated public.organization_subscriptions;
  v_next_status public.subscription_status;
  v_started_at timestamptz;
  v_trial_starts_at timestamptz;
  v_trial_ends_at timestamptz;
  v_period_starts_at timestamptz;
  v_period_ends_at timestamptz;
  v_cancel_at_period_end boolean;
  v_cancel_requested_at timestamptz;
  v_canceled_at timestamptz;
  v_ended_at timestamptz;
  v_event_type text;
BEGIN
  IF NOT private.is_valid_subscription_event_metadata(v_metadata) THEN
    RAISE EXCEPTION 'Subscription event metadata failed shape, size, or sensitive-key validation'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_current
  FROM public.organization_subscriptions AS s
  WHERE s.id = p_subscription_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization subscription not found'
      USING ERRCODE = 'P0002';
  END IF;

  v_actor_user_id := private.resolve_and_verify_subscription_actor(
    v_current.organization_id,
    p_actor_user_id,
    p_actor_type
  );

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
  v_cancel_requested_at := v_current.cancel_requested_at;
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
    v_cancel_requested_at := NULL;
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
    v_cancel_at_period_end := false;
    v_cancel_requested_at := NULL;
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
    IF v_current.cancel_at_period_end THEN
      RAISE EXCEPTION 'Subscription already has cancellation scheduled at period end'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := v_current.status;
    v_cancel_at_period_end := true;
    v_cancel_requested_at := v_now;
    v_canceled_at := NULL;
    v_event_type := 'subscription.cancel_scheduled';

  ELSIF p_operation = 'revert_cancel' THEN
    IF v_current.status NOT IN (
      'trialing'::public.subscription_status,
      'active'::public.subscription_status,
      'past_due'::public.subscription_status
    ) OR NOT v_current.cancel_at_period_end THEN
      RAISE EXCEPTION 'Subscription does not have a pending cancellation to revert'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := v_current.status;
    v_cancel_at_period_end := false;
    v_cancel_requested_at := NULL;
    v_canceled_at := NULL;
    v_event_type := 'subscription.cancel_reverted';

  ELSIF p_operation = 'cancel_immediately' THEN
    v_next_status := 'canceled'::public.subscription_status;
    v_cancel_at_period_end := false;
    v_cancel_requested_at := COALESCE(v_current.cancel_requested_at, v_now);
    v_canceled_at := v_now;
    v_ended_at := v_now;
    v_event_type := 'subscription.canceled';

  ELSIF p_operation = 'finalize_cancel' THEN
    IF NOT v_current.cancel_at_period_end THEN
      RAISE EXCEPTION 'Only subscriptions with a scheduled period-end cancellation can run finalize_cancel'
        USING ERRCODE = 'P0001';
    END IF;
    v_next_status := 'canceled'::public.subscription_status;
    v_cancel_at_period_end := false;
    v_cancel_requested_at := COALESCE(v_current.cancel_requested_at, v_now);
    v_canceled_at := v_now;
    v_ended_at := v_now;
    v_event_type := 'subscription.canceled';

  ELSIF p_operation = 'expire' THEN
    v_next_status := 'expired'::public.subscription_status;
    v_cancel_at_period_end := false;
    v_canceled_at := NULL;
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
    cancel_requested_at = v_cancel_requested_at,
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
    v_actor_user_id,
    p_actor_type,
    v_metadata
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
