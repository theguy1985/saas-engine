-- =============================================================================
-- Milestone 03.1 — Projects & Organization-Scoped Resources
-- =============================================================================
-- Reference organization-scoped product module schema establishing:
--   - public.project_status enum ('active', 'archived')
--   - public.projects table with tenant FK (ON DELETE CASCADE), per-org unique
--     slug, validated name/slug/description constraints, and listing index
--   - Least-privilege column-scoped grants (no client DELETE)
--   - Row-Level Security isolating reads/writes by organization_id
--   - BEFORE UPDATE trigger guarding immutable fields and owner/admin-only
--     archive/restore status transitions
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.project_status AS ENUM ('active', 'archived');

-- -----------------------------------------------------------------------------
-- 2. Table, Constraints, Indexes & RLS Activation
-- -----------------------------------------------------------------------------
CREATE TABLE public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  description text,
  status public.project_status NOT NULL DEFAULT 'active'::public.project_status,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_name_not_blank CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT projects_slug_format CHECK (
    char_length(slug) BETWEEN 2 AND 63
    AND slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
  ),
  CONSTRAINT projects_description_length CHECK (
    description IS NULL OR char_length(description) <= 2000
  ),
  CONSTRAINT projects_org_slug_unique UNIQUE (organization_id, slug)
);

CREATE INDEX projects_org_status_created_idx
  ON public.projects (organization_id, status, created_at DESC, id DESC);

CREATE INDEX projects_created_by_idx
  ON public.projects (created_by);

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 3. Least-Privilege Table Grants
-- -----------------------------------------------------------------------------
-- Permanent project deletion is intentionally disabled for clients; projects are
-- archived via status updates or cascade-deleted when the parent organization
-- is deleted.
REVOKE ALL ON TABLE public.projects FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.projects TO authenticated;
GRANT INSERT (organization_id, name, slug, description, created_by)
  ON TABLE public.projects TO authenticated;
GRANT UPDATE (name, slug, description, status)
  ON TABLE public.projects TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. Triggers & Invariant Enforcement
-- -----------------------------------------------------------------------------
CREATE TRIGGER projects_set_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- Enforces immutable tenant/creator ownership and restricts archive/restore
-- status transitions strictly to organization owners and admins.
-- SECURITY DEFINER is required so role lookup works deterministically without
-- recursive policy side effects.
CREATE OR REPLACE FUNCTION private.guard_project_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Project organization_id cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'Project created_by cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT private.has_organization_role(
      OLD.organization_id,
      ARRAY['owner', 'admin']::public.organization_role[]
    ) THEN
      RAISE EXCEPTION 'Only organization owners and admins can archive or restore projects'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_project_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER projects_guard_changes
  BEFORE UPDATE ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_project_changes();

-- -----------------------------------------------------------------------------
-- 5. Row-Level Security Policies
-- -----------------------------------------------------------------------------
CREATE POLICY projects_select_member
  ON public.projects
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND private.is_organization_member(organization_id)
  );

CREATE POLICY projects_insert_member
  ON public.projects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND created_by = auth.uid()
    AND status = 'active'::public.project_status
    AND private.is_organization_member(organization_id)
  );

CREATE POLICY projects_update_member
  ON public.projects
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND private.is_organization_member(organization_id)
  )
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND private.is_organization_member(organization_id)
  );
