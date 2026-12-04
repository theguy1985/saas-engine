-- =============================================================================
-- Milestone 03.3 — Product Catalog & Organization Product Access
-- =============================================================================
-- Forward-only migration establishing:
--   - public.catalog_product_status enum ('draft', 'published', 'retired')
--   - public.organization_product_access_status enum ('enabled', 'suspended', 'revoked')
--   - public.platform_products (customer-facing published metadata only)
--   - public.organization_product_access (per-organization access control state)
--   - Least-privilege RLS & read-only client privileges (zero client writes)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.catalog_product_status AS ENUM ('draft', 'published', 'retired');
CREATE TYPE public.organization_product_access_status AS ENUM ('enabled', 'suspended', 'revoked');

-- -----------------------------------------------------------------------------
-- 2. Platform Product Catalog
-- -----------------------------------------------------------------------------
CREATE TABLE public.platform_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id text NOT NULL,
  name text NOT NULL,
  description text,
  status public.catalog_product_status NOT NULL DEFAULT 'draft'::public.catalog_product_status,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_products_module_id_unique UNIQUE (module_id),
  CONSTRAINT platform_products_module_id_format CHECK (module_id ~ '^[a-z][a-z0-9-]{1,47}$'),
  CONSTRAINT platform_products_name_not_blank CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT platform_products_description_length CHECK (
    description IS NULL OR char_length(description) <= 2000
  )
);

CREATE INDEX platform_products_status_name_idx
  ON public.platform_products (status, name ASC, id ASC);

ALTER TABLE public.platform_products ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_products FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_products TO authenticated;

CREATE TRIGGER platform_products_set_updated_at
  BEFORE UPDATE ON public.platform_products
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

-- Enforces immutable module_id linkage and controlled lifecycle transitions
-- ('draft' -> 'published' | 'retired'; 'published' -> 'retired'; 'retired' is terminal).
CREATE OR REPLACE FUNCTION private.guard_platform_product_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.module_id IS DISTINCT FROM OLD.module_id THEN
    RAISE EXCEPTION 'Catalog product module_id cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'retired'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Retired catalog products cannot transition back to %', NEW.status
        USING ERRCODE = 'P0001';
    END IF;

    IF OLD.status = 'published'::public.catalog_product_status
      AND NEW.status = 'draft'::public.catalog_product_status THEN
      RAISE EXCEPTION 'Published catalog products cannot revert to draft; retire instead'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_platform_product_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER platform_products_guard_changes
  BEFORE UPDATE ON public.platform_products
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_platform_product_changes();

-- Only authenticated users may inspect published product catalog entries.
-- Draft and retired products remain hidden from customer queries.
CREATE POLICY platform_products_select_published
  ON public.platform_products
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND status = 'published'::public.catalog_product_status
  );

-- -----------------------------------------------------------------------------
-- 3. Organization Product Access
-- -----------------------------------------------------------------------------
CREATE TABLE public.organization_product_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.platform_products(id) ON DELETE RESTRICT,
  status public.organization_product_access_status NOT NULL DEFAULT 'enabled'::public.organization_product_access_status,
  enabled_at timestamptz,
  suspended_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_product_access_org_product_unique UNIQUE (organization_id, product_id),
  CONSTRAINT organization_product_access_enabled_timestamp CHECK (
    status <> 'enabled'::public.organization_product_access_status OR enabled_at IS NOT NULL
  ),
  CONSTRAINT organization_product_access_suspended_timestamp CHECK (
    status <> 'suspended'::public.organization_product_access_status OR suspended_at IS NOT NULL
  ),
  CONSTRAINT organization_product_access_revoked_timestamp CHECK (
    status <> 'revoked'::public.organization_product_access_status OR revoked_at IS NOT NULL
  )
);

CREATE INDEX organization_product_access_org_status_idx
  ON public.organization_product_access (organization_id, status, product_id);

CREATE INDEX organization_product_access_product_id_idx
  ON public.organization_product_access (product_id);

ALTER TABLE public.organization_product_access ENABLE ROW LEVEL SECURITY;

-- Customer clients may read access state for their own organization only.
-- Provisioning, suspension, and revocation are reserved strictly for database
-- administration / future platform-admin workflows.
REVOKE ALL ON TABLE public.organization_product_access FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.organization_product_access TO authenticated;

CREATE TRIGGER organization_product_access_set_updated_at
  BEFORE UPDATE ON public.organization_product_access
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE FUNCTION private.guard_organization_product_access_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.product_id IS DISTINCT FROM OLD.product_id THEN
    RAISE EXCEPTION 'Organization product access organization_id and product_id cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_organization_product_access_changes() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organization_product_access_guard_changes
  BEFORE UPDATE ON public.organization_product_access
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_organization_product_access_changes();

CREATE POLICY organization_product_access_select_member
  ON public.organization_product_access
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND private.is_organization_member(organization_id)
  );
