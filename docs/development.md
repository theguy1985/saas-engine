# Development Guide

[← Back to Documentation Catalogue](README.md)

## 1. Local Environment Setup

### Node.js & Dependencies

This repository pins Node.js `24` in [`.nvmrc`](../.nvmrc) (consistent with Docker and GitHub Actions):

```bash
nvm use # optional, if using nvm
pnpm install
```

### Configure Environment Variables

Copy `.env.example` into `apps/console/.env.local` (or root `.env` when running via Docker Compose):

```bash
cp .env.example apps/console/.env.local
```

Important rules (full reference in [Environment & Configuration](environment.md)):

- Only `NEXT_PUBLIC_*` variables are safe for browser bundles.
- Never prefix `DATABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` with `NEXT_PUBLIC_`.
- Never commit `.env` or `.env.local` files.

### Run the Console (Development & Standalone Production)

```bash
# Development server
pnpm dev

# Production standalone build & local start
pnpm build
pnpm --filter @saas-engine/console start
```

Visit [http://localhost:3000](http://localhost:3000) for the Overview dashboard, [http://localhost:3000/status](http://localhost:3000/status) for readiness status, and [http://localhost:3000/auth/sign-in](http://localhost:3000/auth/sign-in) for authentication. See [Health, Readiness & Diagnostics](health-monitoring.md) and [Authentication, Session Refresh & Profiles](authentication.md) for details.

---

## 2. Local Supabase Workflow

The Supabase CLI is installed as a workspace devDependency (`supabase`). Make sure **Docker** is running before executing local database commands.

### 1. Start Supabase Locally

```bash
pnpm supabase:start
```

After startup, copy the printed **Project URL** (`http://127.0.0.1:54321`) and **Publishable / Anon Key** into `apps/console/.env.local`, along with the local PostgreSQL URL (`postgresql://postgres:postgres@127.0.0.1:54322/postgres`) as `DATABASE_URL`.

### 2. Stop Supabase

```bash
pnpm supabase:stop
```

### 3. Reset the Local Database

Applies all migrations from scratch and runs `supabase/seed.sql`:

```bash
pnpm supabase:reset
```

### 4. Create a Migration

Migrations use the timestamp convention `YYYYMMDDHHMMSS_description.sql`:

```bash
pnpm exec supabase migration new create_example_table
```

### 5. Apply Migrations

Apply pending local migrations without resetting existing data:

```bash
pnpm exec supabase migration up
```

### 6. Generate TypeScript Database Types

Generate strict TypeScript types directly from the local `public` schema:

```bash
pnpm supabase:types
```

This atomically writes `apps/console/src/types/database.types.ts` via a temporary file only after generation succeeds, preventing empty or truncated type files on error. See [Database Schema, Multi-Tenancy & RLS](database.md) for the schema, RLS policy behavior, and migration details.

### Local vs. Production Supabase Settings

- `supabase/config.toml` standardizes local URLs on `http://localhost:3000` with `enable_confirmations = false` and `secure_password_change = false` for local SMTP testing (`[local_smtp]`).
- Production Supabase projects must enable email confirmations, enforce strict redirect URL allowlists, and store all secrets outside version control.

---

## 3. Quality, Testing & Nx Commands

```bash
# Inspect Nx workspace projects and dependency graph
pnpm nx show projects
pnpm nx graph

# Formatting, linting, config validation, and strict type checks
pnpm format:check
pnpm lint
pnpm typecheck
pnpm exec supabase config validate

# Unit tests (Vitest)
pnpm test

# Database schema & real PostgreSQL/Supabase RLS security tests (requires local Supabase)
pnpm test:db

# Production build
pnpm build

# End-to-end tests (Playwright — install Chromium once first)
pnpm --filter @saas-engine/console exec playwright install chromium
pnpm test:e2e
```

---

## 4. Docker Build & Run

Build the production multi-stage image (runs as non-root `nextjs` user):

```bash
docker build -t saas-engine-console .
```

Run the container with runtime environment variables:

```bash
docker run --rm -p 3000:3000 \
  -e NEXT_PUBLIC_APP_URL=http://localhost:3000 \
  -e NEXT_PUBLIC_SUPABASE_URL=http://host.docker.internal:54321 \
  -e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-local-publishable-key> \
  saas-engine-console
```

Or run via Docker Compose (which maps `host.docker.internal` automatically and avoids conflicting PostgreSQL containers):

```bash
docker compose up --build
```
