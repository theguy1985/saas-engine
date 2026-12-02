# SaaS Engine — Developer Documentation Catalogue

Welcome to the **SaaS Engine** developer documentation hub. Use this catalogue to navigate architecture guides, local setup workflows, security references, architectural decisions, and contributor rules.

> **Current Milestone:** `01.1` (Hardened Foundation). Authentication, multi-tenancy, RBAC, billing, and module/plugin systems are planned for future milestones and are explicitly not implemented yet.

---

## Quick Navigation by Task

| If you want to...                                                     | Start here                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Install dependencies, start the console, or run tests                 | [Development Guide](development.md)                                               |
| Understand the monorepo layout, Nx boundaries, and roadmap            | [Architecture Overview](architecture.md)                                          |
| Configure `.env.local`, Supabase keys, or strict production mode      | [Environment & Configuration](environment.md)                                     |
| Integrate or debug `/api/health`, `/api/health/ready`, or diagnostics | [Health, Readiness & Diagnostics](health-monitoring.md)                           |
| Run local Supabase, create migrations, or generate DB types           | [Development Guide — Supabase Workflow](development.md#2-local-supabase-workflow) |
| Build and run the production Docker container                         | [Development Guide — Docker Build & Run](development.md#4-docker-build--run)      |
| Review why key technical choices were made                            | [Architecture Decision Records](#architecture-decision-records-adrs)              |
| Check mandatory coding, security, and doc-sync rules                  | [Engineering Rules](#engineering-rules)                                           |

---

## Documentation Catalogue

### Core Guides

| Document                                                | Audience                | Summary                                                                      |
| ------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| [Repository README](../README.md)                       | All contributors        | Project overview, technology stack, quickstart commands, and license         |
| [Architecture Overview](architecture.md)                | Architects & developers | Modular monolith design, Nx tags & boundaries, Supabase role, and roadmap    |
| [Development Guide](development.md)                     | Developers              | Local setup, standalone start, Supabase CLI workflow, testing, and Docker    |
| [Environment & Configuration](environment.md)           | Developers & operators  | Public vs `server-only` env validation, URL protocol checks, and strict mode |
| [Health, Readiness & Diagnostics](health-monitoring.md) | Developers & operators  | Liveness vs readiness endpoints, `SELECT 1` probing, timeouts, and redaction |

### Architecture Decision Records (ADRs)

| ADR                                                                                                     | Status   | Summary                                                                                           |
| ------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------- |
| [ADR 0001: Foundation Stack and Monorepo Architecture](decisions/0001-foundation-stack.md)              | Accepted | Nx + pnpm workspace, Next.js modular monolith, shared config, local Supabase CLI, non-root Docker |
| [ADR 0002: Environment Security & Health Hardening](decisions/0002-environment-and-health-hardening.md) | Accepted | `server-only` env isolation, liveness/readiness/diagnostics split, `postgres` `SELECT 1` probe    |

### Engineering Rules

Project-wide rules in [`.agents/rules/`](../.agents/rules/) apply to all contributors and AI coding agents:

| Rule File                                                | Scope                                                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [Architecture Rules](../.agents/rules/architecture.md)   | Modular monolith boundaries, package exports, and test discipline            |
| [TypeScript Rules](../.agents/rules/typescript.md)       | Strict compiler settings, Zod inference, and forbidden unsafe patterns       |
| [Database Rules](../.agents/rules/database.md)           | SQL migrations, RLS mandate for future tenant tables, and credential hygiene |
| [Security Rules](../.agents/rules/security.md)           | Fail-closed validation, trust boundaries, and secret protection              |
| [Documentation Rules](../.agents/rules/documentation.md) | Mandatory doc-sync matrix, catalogue registration, and accuracy standards    |

---

## Maintaining This Catalogue

Per [Documentation Rules](../.agents/rules/documentation.md), whenever you add a document under `docs/` or change commands, environment variables, endpoints, or architecture:

1. Update the affected documentation in the same change/PR.
2. Register any new guide or ADR in this catalogue (`docs/README.md`).
3. Verify formatting with `pnpm format:check`.

