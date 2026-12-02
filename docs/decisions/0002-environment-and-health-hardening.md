# ADR 0002: Environment Security and Health Monitoring Hardening

- **Status**: Accepted
- **Date**: 2026-12-02

## Context

Following the initial Milestone 01 foundation review, several security and operational boundaries required tightening before adding authentication and multi-tenancy:

1. Public and server-only environment parsing shared a single file without build-time `server-only` protection.
2. `GET /api/health` returned Node.js version and internal subsystem details on an unauthenticated endpoint.
3. Database checks used raw TCP socket reachability rather than an authenticated SQL query.
4. `supabase:types` redirected stdout directly to the output file, risking an empty/truncated file on CLI failure.

## Decisions

1. **Dedicated `server-only` Environment Module**: Split public validation (`apps/console/src/lib/env.ts`) from server-only validation (`apps/console/src/lib/env.server.ts`, guarded with `import "server-only"`), enforce `http:`/`https:` and `postgres:`/`postgresql:` protocols, and add `STRICT_ENV_VALIDATION` support.
2. **Liveness / Readiness / Diagnostics Separation**:
   - `GET /api/health` returns minimal liveness JSON only.
   - `GET /api/health/ready` returns sanitized readiness states with `200` (`ready`/`degraded`) or `503` (`unhealthy`).
   - `getInternalDiagnostics()` remains `server-only`, with detailed UI diagnostics restricted to `development`/`test`.
3. **Zero-Dependency `postgres` for `SELECT 1` Readiness**: Adopted `postgres@4.x` solely inside server-only health checks (`max: 1`, bounded timeout, `sql.end()` cleanup) rather than adding a full ORM or treating TCP socket connect as database query readiness.
4. **Atomic Type Generation & Standalone Start**: Replaced shell redirection in `pnpm supabase:types` with `scripts/gen-supabase-types.mjs` (temp file + atomic rename) and updated `@saas-engine/console` `"start"` script to run `.next/standalone/apps/console/server.js`.

## Consequences

- Browser bundles cannot import server-only env or health modules without failing Next.js compilation.
- Public health endpoints disclose zero infrastructure topology, credentials, or raw errors.
- Local and CI typechecking, unit tests (25 tests), Playwright E2E, Docker, and local Supabase runtime checks are verified cleanly.
