# Database Rules

## Source of Truth & Migrations

- **PostgreSQL Is the Source of Truth**: All schema definitions, constraints, indexes, and policies live in versioned SQL migrations under `supabase/migrations/`.
- **Migration Naming Convention**: Name all migrations as `YYYYMMDDHHMMSS_description.sql` (generated via `pnpm exec supabase migration new <description>`).
- **Never Modify Production Manually**: Never apply ad-hoc DDL changes directly to staging or production databases.
- **Protect Supabase-Managed Schemas**: Never manually recreate or alter Supabase-managed internal schemas (`auth`, `storage`, `realtime`).

## Multi-Tenancy & Row-Level Security (Future Milestones)

- **Mandatory RLS**: Every tenant-owned table introduced in future milestones must enable Row-Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`) in the same migration that creates the table.
- **Defense in Depth**: Database access control must never rely solely on frontend or application-layer checks.
- **Cross-Tenant Testing**: Every tenant-scoped feature must include automated negative tests verifying cross-tenant isolation.
- **Credential Hygiene**: Never expose `DATABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` to client bundles or commit secrets to Git.
