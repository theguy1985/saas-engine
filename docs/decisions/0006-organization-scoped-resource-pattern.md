# ADR 0006: Reference Pattern for Organization-Scoped Product Resources

- **Status:** Accepted
- **Date:** 2026-12-02
- **Milestone:** 03.1 — Projects & Organization-Scoped Resources

---

## Context

`public.projects` is the first product resource built on top of Milestone 02.1–02.4 tenancy primitives (`organizations`, `organization_memberships`, `organization_role`, and `profiles.active_organization_id`). Future modules will follow the exact security and layering contract established here.

Key design tensions required clear resolution:

1. **Same-table mixed role permissions**: All members may create projects and update `name`, `slug`, and `description`, whereas only `owner` and `admin` may transition `status` (`active` ↔ `archived`), and no client role may delete rows permanently.
2. **Per-user context vs. resource authorization**: `/projects` and `/projects/new` operate in the active organization, yet explicit resource mutations (`projectId`) and detail routes must never assume that a stale UI selection grants access to a resource.

---

## Decision

1. **Combined RLS + Column Grants + `BEFORE UPDATE` Role-Transition Guard**:
   - Standard RLS `FOR UPDATE` policies authorize organization members at the row level via `private.is_organization_member(organization_id)`.
   - Column-level `GRANT INSERT (organization_id, name, slug, description, created_by)` and `GRANT UPDATE (name, slug, description, status)` block modifications to `id`, `organization_id`, `created_by`, `created_at`, and `updated_at`, while omitting `DELETE` privilege prevents permanent deletion from clients.
   - `BEFORE UPDATE` trigger `private.guard_project_changes()` (`SECURITY DEFINER`, `SET search_path = ''`) rejects `organization_id`/`created_by` changes and checks `private.has_organization_role(OLD.organization_id, ARRAY['owner', 'admin']::public.organization_role[])` whenever `NEW.status IS DISTINCT FROM OLD.status`.
2. **Server-Derived Creation Scope & Independent Mutation Verification**:
   - `createProjectAction` derives `organization_id` strictly from server-side `resolveActiveOrganizationForClient()`, never accepting `organizationId` from browser form inputs.
   - `authorizeProjectMutation` and `getActiveOrganizationProjectBySlug` independently query `organization_memberships` for the target project's `organization_id` alongside PostgreSQL RLS enforcement.

---

## Consequences

- Security invariants hold even against direct PostgREST calls outside Next.js Server Actions.
- Future organization-scoped tables can reuse the exact three-layer database pattern (`is_organization_member` RLS + column grants + `guard_*_changes` trigger) without introducing parallel authorization systems or service-role clients.
