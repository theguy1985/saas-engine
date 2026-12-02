# Projects & Organization-Scoped Resource Reference Architecture

[← Back to Documentation Catalogue](README.md)

This guide documents **Milestone 03.1** (`public.projects`) in `apps/console` (`@saas-engine/console`), which serves as the canonical reference pattern for organization-scoped product resources built on PostgreSQL Row-Level Security (RLS) and active organization context.

> **Scope Note:** Project creation, listing with active/archived filters, metadata editing, and role-gated archive/restore workflows are implemented. Tasks, billing, usage metering, and real-time collaboration belong to subsequent milestones.

---

## 1. Project Schema & Indexes

Defined in [`20261202103500_projects_foundation.sql`](../supabase/migrations/20261202103500_projects_foundation.sql):

- **Enum**: `public.project_status` (`'active'`, `'archived'`).
- **Table**: `public.projects`
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE`
  - `name text NOT NULL` — trimmed length `1..120` (`projects_name_not_blank`)
  - `slug text NOT NULL` — length `2..63`, format `^[a-z0-9]+(?:-[a-z0-9]+)*$` (`projects_slug_format`)
  - `description text` — nullable, length `<= 2000` (`projects_description_length`)
  - `status public.project_status NOT NULL DEFAULT 'active'`
  - `created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id)`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - `updated_at timestamptz NOT NULL DEFAULT now()` (refreshed by `private.set_updated_at()`)
- **Uniqueness & Listing Indexes**:
  - `projects_org_slug_unique`: `UNIQUE (organization_id, slug)` — slugs must be unique inside an organization, while distinct organizations can reuse the same slug independently.
  - `projects_org_status_created_idx`: `(organization_id, status, created_at DESC, id DESC)` — accelerates active-org listing, status filtering (`active` / `archived`), and newest-first ordering.
  - `projects_created_by_idx`: `(created_by)`.

---

## 2. Role Permissions & RLS Design

| Capability                     | `owner` | `admin` | `member` | Non-Member / `anon` |
| ------------------------------ | ------- | ------- | -------- | ------------------- |
| View projects                  | Yes     | Yes     | Yes      | Denied              |
| Create active project          | Yes     | Yes     | Yes      | Denied              |
| Update name, slug, description | Yes     | Yes     | Yes      | Denied              |
| Archive / restore project      | Yes     | Yes     | Denied   | Denied              |
| Permanent delete               | Denied  | Denied  | Denied   | Denied              |

### PostgreSQL Enforcement Layers

1. **Row-Level Security (`public.projects`)**:
   - `projects_select_member`: `auth.uid() IS NOT NULL AND private.is_organization_member(organization_id)`
   - `projects_insert_member`: enforces membership, `created_by = auth.uid()`, and initial `status = 'active'`.
   - `projects_update_member`: permits organization members to reach `UPDATE` validation for rows in their tenant.
   - No `DELETE` policy or privilege is granted to clients; projects are archived via status updates or cascade-deleted when the parent organization is deleted.
2. **Column-Level Privileges**:
   - `GRANT SELECT ON TABLE public.projects TO authenticated;`
   - `GRANT INSERT (organization_id, name, slug, description, created_by)` — blocks arbitrary initial `status`, `id`, or timestamp spoofing.
   - `GRANT UPDATE (name, slug, description, status)` — prevents updating `organization_id`, `created_by`, `id`, `created_at`, or `updated_at`.
3. **`BEFORE UPDATE` Guard Trigger (`private.guard_project_changes`)**:
   - Rejects modifications to `organization_id` or `created_by` with SQLSTATE `42501`.
   - When `NEW.status IS DISTINCT FROM OLD.status`, verifies `private.has_organization_role(OLD.organization_id, ARRAY['owner', 'admin']::public.organization_role[])` and rejects `member` status changes with SQLSTATE `42501`.

---

## 3. Domain Architecture (`apps/console/src/lib/projects/`)

| Layer          | Location                                                    | Responsibility                                                                                       |
| -------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Role Helpers   | [`roles.ts`](../apps/console/src/lib/projects/roles.ts)     | Reuses `OrganizationRole` for UI/domain capability checks and status filters.                        |
| Schemas        | [`schemas.ts`](../apps/console/src/lib/projects/schemas.ts) | Reuses `ORGANIZATION_SLUG_REGEX` / `generateOrganizationSlug` and validates create/update/status.    |
| Error Mapping  | [`errors.ts`](../apps/console/src/lib/projects/errors.ts)   | Maps `23505`, `23514`, `23503`, and `42501` trigger/RLS rejections to safe user messages.            |
| Server Queries | [`server.ts`](../apps/console/src/lib/projects/server.ts)   | `server-only` active-org listing and slug detail queries with independent membership verification.   |
| Server Actions | [`actions.ts`](../apps/console/src/lib/projects/actions.ts) | Mutations (`createProjectAction`, `updateProjectAction`, `changeProjectStatusAction`) backed by RLS. |

---

## 4. Active Organization Resolution & Route Conventions

- **`/projects`**: Protected by Next.js Proxy (`PROTECTED_ROUTE_PREFIXES`), lists projects for the active organization via `listActiveOrganizationProjects`, supports `All` / `Active` / `Archived` filters (`?status=...`), and renders an explicit empty state when no active organization exists or no projects match.
- **`/projects/new`**: Derives `organization_id` strictly server-side from `resolveActiveOrganizationForClient` — never accepts an `organizationId` from browser form inputs.
- **`/projects/[slug]`**: Resolves the project within the active organization via `getActiveOrganizationProjectBySlug` and independently verifies caller membership in `public.organization_memberships`. Missing, cross-tenant, or non-matching-org slugs trigger the local [`not-found.tsx`](../apps/console/src/app/projects/[slug]/not-found.tsx) boundary.
- **Mutations by `projectId`**: `updateProjectAction` and `changeProjectStatusAction` never trust active-organization context alone as authorization; `authorizeProjectMutation` reads the target project via RLS and independently checks `organization_memberships` for that specific `project.organization_id`.

---

## 5. Checklist for Future Organization-Scoped Resources

When adding subsequent multi-tenant resources (e.g., billing entities, environments, API keys, tasks):

1. Include `organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE` and composite listing indexes leading with `(organization_id, ...)`.
2. Reuse `private.set_updated_at()`, `private.is_organization_member()`, and `private.has_organization_role()` rather than introducing new membership/JWT helpers.
3. Combine RLS policies with column-level `GRANT INSERT (...)` / `GRANT UPDATE (...)` and a `BEFORE UPDATE` `guard_*_changes` trigger to enforce immutable `organization_id`/`created_by` and any role-specific column transitions.
4. Keep `active_organization_id` strictly as selection/navigation context; verify membership against the resource's actual `organization_id` on every mutation and explicit resource lookup.
5. Add unit tests, real PostgreSQL RLS integration tests (`pnpm test:db`), and Playwright E2E coverage verifying cross-tenant denial and role restrictions.
