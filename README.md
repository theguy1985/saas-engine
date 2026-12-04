# SaaS Engine

An open-source, developer-first, modular SaaS platform foundation built to power multiple independent SaaS products on shared infrastructure, strict architectural boundaries, and Supabase PostgreSQL.

> **Current Status — Milestone 04.1 (Subscription Domain Model):**
> This repository builds on the hardened Milestone 01.1 foundation, Milestone 02.1–02.4 identity and multi-tenancy infrastructure, Milestone 03.1 internal Projects module, Milestone 03.2 static module registry, Milestone 03.3 commercial product catalog & access control, Milestone 03.4–03.5 internal Platform Administration & Operational Readiness (`/platform-admin`), and the provider-independent organization subscription domain (`public.organization_subscriptions`, append-only `public.organization_subscription_events`, pure lifecycle validation, and read-only `/organizations/[slug]/subscriptions` overview). External payment providers, checkout, pricing plans, invoices, and automated entitlements are **not implemented yet** and belong to upcoming milestones.

---

## Developer Documentation Catalogue

Browse the full [Developer Documentation Catalogue](docs/README.md) or jump straight to a guide:

- [Architecture Overview](docs/architecture.md) — Modular monolith design, Nx boundaries, Supabase responsibility, and roadmap
- [Development Guide](docs/development.md) — Prerequisites, local dev, standalone start, Supabase CLI workflow, testing, and Docker
- [Environment & Configuration](docs/environment.md) — Public vs `server-only` env validation, URL protocol rules, and strict mode
- [Health, Readiness & Diagnostics](docs/health-monitoring.md) — `/api/health`, `/api/health/ready`, `SELECT 1` probes, and redaction
- [Database Schema, Multi-Tenancy & RLS](docs/database.md) — Profiles, organizations, memberships, roles, RLS policies, and security tests
- [Authentication, Session Refresh & Profiles](docs/authentication.md) — Supabase SSR clients, Next.js 16 Proxy, auth flows, route protection, and profiles
- [Organizations, Memberships & Invitations](docs/organizations.md) — Organization CRUD, role authority, invitation lifecycle, email delivery, and active-org switching
- [Projects & Organization-Scoped Resources](docs/projects.md) — Reference product module with PostgreSQL RLS, role-gated lifecycle, and active-org scoping
- [Product Module Registry & Composition](docs/product-modules.md) — Manifest contract, static registry, grouped navigation, and isolation boundaries
- [Product Catalog & Organization Product Access](docs/product-catalog-and-access.md) — Internal vs. commercial products, catalog lifecycle, org access RLS, and resolver
- [Platform Administration & Product Operations](docs/platform-administration.md) — Controlled bootstrap, `super_admin` vs. `operator` permissions, scoped RPCs, audit trail & recovery
- [Platform Operations & Readiness Guide](docs/platform-operations.md) — Health indicators, registry/catalog diagnostics, audit filtering, recovery & deployment checks
- [Subscription Domain Model](docs/subscription-domain.md) — Organization-owned subscription lifecycle, append-only events, RLS & provider boundaries
- [Architecture Decision Records](docs/README.md#architecture-decision-records-adrs) — ADR 0001 through ADR 0011
- [Engineering & Documentation Rules](.agents/rules/documentation.md) — Mandatory doc-sync, security, database, and TypeScript rules

---

## Product Vision

SaaS Engine is designed as a **modular monolith with independently deployable product applications**. Rather than duplicating authentication, organization tenancy, entitlements, metering, and operational tooling across separate SaaS startups or internal products, teams build on a single cohesive foundation with explicit package boundaries and a future developer SDK.

---

## Technology Stack

| Layer                  | Technology                                        |
| ---------------------- | ------------------------------------------------- |
| Monorepo               | Nx                                                |
| Package Manager        | pnpm (`10.x`)                                     |
| Language               | TypeScript (strict mode)                          |
| Frontend / Console     | Next.js App Router (`16.x`), React (`19.x`)       |
| Runtime                | Node.js LTS (`24.x`, pinned in `.nvmrc`)          |
| Backend Infrastructure | Supabase (PostgreSQL + Auth + Storage)            |
| Database Health Probe  | `postgres` (zero-dependency `SELECT 1` readiness) |
| Styling                | Tailwind CSS v4                                   |
| Validation             | Zod                                               |
| Unit Testing           | Vitest                                            |
| E2E Testing            | Playwright                                        |
| Linting & Formatting   | ESLint (flat config) + Prettier                   |
| CI/CD                  | GitHub Actions                                    |
| Containers             | Docker (multi-stage non-root standalone runtime)  |

---

## Architecture Overview

```text
saas-framework/
├── apps/
│   └── console/               # Platform administration & diagnostics Next.js app
├── packages/
│   └── shared-config/         # Shared ESLint, TypeScript, and Prettier presets
├── scripts/
│   └── gen-supabase-types.mjs # Atomic Supabase TypeScript type generator
├── supabase/
│   ├── config.toml            # Local Supabase stack configuration
│   ├── migrations/            # Versioned SQL migrations (YYYYMMDDHHMMSS_description.sql)
│   └── seed.sql               # Local development seed script
├── .agents/rules/             # Permanent AI & contributor engineering rules
├── .github/workflows/ci.yml   # GitHub Actions quality and E2E pipeline
├── docs/                      # Developer documentation catalogue, guides, and ADRs
├── .nvmrc                     # Pinned Node.js version (24)
├── Dockerfile                 # Multi-stage non-root production container for console
└── docker-compose.yml         # Local containerized console runner
```

See [docs/architecture.md](docs/architecture.md) for boundary rules, dependency constraints, and the multi-milestone roadmap.

---

## Prerequisites

- **Node.js** `>= 22.0.0` (Node `24` LTS pinned in [`.nvmrc`](.nvmrc))
- **pnpm** `>= 10.0.0` (via `corepack enable` or standalone install)
- **Docker** (required only for local Supabase stack and container builds)

---

## Installation

```bash
pnpm install
```

Copy the environment template if you want to connect `apps/console` to a local or hosted Supabase instance:

```bash
cp .env.example apps/console/.env.local
```

> Without `.env.local`, the console still runs and honestly reports Supabase and PostgreSQL as **Not configured**. See [docs/environment.md](docs/environment.md) for variable rules and strict production mode.

---

## Development Commands

| Command                                    | Description                                                   |
| ------------------------------------------ | ------------------------------------------------------------- |
| `pnpm dev`                                 | Start the Next.js platform console on `http://localhost:3000` |
| `pnpm build`                               | Build all applications via Nx (`output: "standalone"`)        |
| `pnpm --filter @saas-engine/console start` | Run the built standalone production server on port `3000`     |
| `pnpm lint`                                | Run ESLint and Nx module boundary checks across all projects  |
| `pnpm typecheck`                           | Run TypeScript strict type checking across all projects       |
| `pnpm test`                                | Execute Vitest unit tests                                     |
| `pnpm test:db`                             | Execute real PostgreSQL/Supabase schema & RLS security tests  |
| `pnpm test:e2e`                            | Execute Playwright end-to-end tests                           |
| `pnpm format`                              | Format repository files with Prettier                         |
| `pnpm format:check`                        | Verify Prettier formatting                                    |
| `pnpm nx show projects`                    | List projects discovered in the Nx workspace                  |

Once running, inspect:

- Overview dashboard: `http://localhost:3000`
- Platform status page: `http://localhost:3000/status`
- Liveness endpoint: `GET http://localhost:3000/api/health`
- Readiness endpoint: `GET http://localhost:3000/api/health/ready`

---

## Supabase Setup

The `supabase` CLI is included as a workspace devDependency and managed via `pnpm` scripts (Docker required):

| Command                              | Description                                                             |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `pnpm supabase:start`                | Start local Supabase containers (Postgres, Auth, Studio, Storage)       |
| `pnpm supabase:stop`                 | Stop local Supabase containers                                          |
| `pnpm supabase:reset`                | Reset local database, apply all migrations, and run `supabase/seed.sql` |
| `pnpm supabase:types`                | Atomically generate TypeScript database types from local schema         |
| `pnpm exec supabase config validate` | Validate `supabase/config.toml` offline                                 |

Full migration and workflow instructions are documented in [docs/development.md](docs/development.md).

---

## Testing

Run unit tests (with Vitest):

```bash
pnpm test
```

Run Playwright E2E tests (install Chromium once via `pnpm --filter @saas-engine/console exec playwright install chromium`):

```bash
pnpm test:e2e
```

---

## Docker Usage

Build the production `console` container image:

```bash
docker build -t saas-engine-console .
```

Run the container locally (without baking secrets into the image):

```bash
docker run --rm -p 3000:3000 \
  -e NEXT_PUBLIC_APP_URL=http://localhost:3000 \
  saas-engine-console
```

Or use Docker Compose alongside host-managed Supabase (`pnpm supabase:start`):

```bash
docker compose up --build
```

---

## Contributing

1. Read the engineering rules in [`.agents/rules/`](.agents/rules/) (including [Documentation Rules](.agents/rules/documentation.md)) and [docs/architecture.md](docs/architecture.md).
2. Update the relevant developer docs in `docs/` and register any new guides in [docs/README.md](docs/README.md) whenever code, config, or commands change.
3. Ensure `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm exec supabase config validate` pass before opening a pull request.
4. Follow the `YYYYMMDDHHMMSS_description.sql` convention for all database migrations.

---

## License

Licensed under the [Apache License 2.0](LICENSE).
