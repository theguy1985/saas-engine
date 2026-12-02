# ADR 0001: Foundation Stack and Monorepo Architecture

- **Status**: Accepted
- **Date**: 2026-12-01

## Context

SaaS Engine is an open-source, developer-first platform designed to host shared core capabilities and multiple independent SaaS products. Milestone 01 establishes the baseline repository structure, tooling, configuration validation, and local database workflow without prematurely implementing business features.

## Decisions

1. **Nx + pnpm Monorepo**: Use `pnpm` workspaces paired with Nx for task caching, project graph inspection, and ESLint-enforced architectural module boundaries.
2. **Modular Monolith First**: Start with `apps/console` (Next.js App Router) handling UI and server-side route handlers directly rather than introducing a separate backend microservice.
3. **Shared Config Package**: Consolidate ESLint flat configs, strict TypeScript `tsconfig` presets, and Prettier settings inside `packages/shared-config` (`@saas-engine/shared-config`) rather than creating empty placeholder domain packages.
4. **Strict Zod Environment Boundary**: Centralize `process.env` reads in `apps/console/src/lib/env.ts`, strictly separating public (`NEXT_PUBLIC_*`) and server-only variables and allowing unconfigured Supabase state to be reported honestly in Milestone 01.
5. **Local Supabase CLI**: Manage local PostgreSQL, Auth, and Storage exclusively through the `supabase` CLI (`supabase/config.toml`) rather than duplicating a PostgreSQL service in `docker-compose.yml`.
6. **Multi-Stage Non-Root Docker Image**: Use Next.js `output: "standalone"` in a `node:24-alpine` multi-stage `Dockerfile` running as non-root user `nextjs` with zero baked-in secrets.

## Consequences

- Contributors have a single reproducible toolchain (`pnpm`, `nx`, `supabase`, `vitest`, `playwright`).
- Architectural boundaries are enforced automatically on every `pnpm lint` and CI run.
- Future milestones can add `packages/core-*` and `packages/module-*` incrementally without restructuring the workspace.
