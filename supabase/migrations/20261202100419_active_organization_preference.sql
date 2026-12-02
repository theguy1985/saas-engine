-- =============================================================================
-- Milestone 02.4 — Active Organization Context & Preference
-- =============================================================================
-- Forward-only migration adding a per-user active organization navigation
-- preference to `public.profiles`:
--   - `active_organization_id` referencing `public.organizations(id) ON DELETE SET NULL`
--   - Column-level `UPDATE (active_organization_id)` grant for `authenticated`
--   - `BEFORE INSERT OR UPDATE OF active_organization_id` membership guard trigger
-- =============================================================================

-- 1. Add active_organization_id preference column to public.profiles
ALTER TABLE public.profiles
  ADD COLUMN active_organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL;

CREATE INDEX profiles_active_organization_id_idx
  ON public.profiles (active_organization_id)
  WHERE active_organization_id IS NOT NULL;

-- 2. Grant column-scoped UPDATE privilege solely for active_organization_id
-- Existing self-only RLS policies (`profiles_select_own`, `profiles_update_own`)
-- remain unchanged, and immutable columns (`id`, `created_at`, `updated_at`)
-- remain non-updatable.
GRANT UPDATE (active_organization_id) ON TABLE public.profiles TO authenticated;

-- 3. Enforce membership invariant on active_organization_id changes in PostgreSQL
-- SECURITY DEFINER is required so the trigger can verify membership atomically
-- with a row-share lock against concurrent membership removal.
CREATE OR REPLACE FUNCTION private.validate_active_organization_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.active_organization_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.active_organization_id IS DISTINCT FROM OLD.active_organization_id) THEN
    PERFORM 1
    FROM public.organization_memberships AS m
    WHERE m.organization_id = NEW.active_organization_id
      AND m.user_id = NEW.id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cannot set active organization to an organization you do not belong to'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.validate_active_organization_membership() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER profiles_validate_active_organization
  BEFORE INSERT OR UPDATE OF active_organization_id ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.validate_active_organization_membership();
