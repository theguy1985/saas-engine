# SaaS Engine — Developer Documentation Catalogue

Welcome to the **SaaS Engine** developer documentation hub. Use this catalogue to navigate architecture guides, local setup workflows, security references, architectural decisions, and contributor rules.

> **Current Milestone:** `04.1` (Subscription Domain Model). PostgreSQL schema, RLS policies, email/password authentication, profile management, organization creation/settings, member role management, scoped teammate profiles, token-hashed invitations, persistent active-organization switching, organization-scoped projects, static product module registry, customer-facing product catalog (`/products`), fail-closed organization product access control, internal platform administration & operational readiness (`/platform-admin`), and the provider-independent organization subscription domain (`organization_subscriptions`, append-only `organization_subscription_events`, `/organizations/[slug]/subscriptions`) are implemented. Billing providers, checkout, pricing plans, invoices, and usage metering belong to future milestones.

---

## Quick Navigation by Task

| If you want to...                                                        | Start here                                                                        |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Install dependencies, start the console, or run tests                    | [Development Guide](development.md)                                               |
| Understand the monorepo layout, Nx boundaries, and roadmap               | [Architecture Overview](architecture.md)                                          |
| Configure `.env.local`, Supabase keys, or strict production mode         | [Environment & Configuration](environment.md)                                     |
| Integrate or debug `/api/health`, `/api/health/ready`, or diagnostics    | [Health, Readiness & Diagnostics](health-monitoring.md)                           |
| Run local Supabase, create migrations, or generate DB types              | [Development Guide — Supabase Workflow](development.md#2-local-supabase-workflow) |
| Understand profiles, organizations, roles, RLS, and DB security tests    | [Database Schema, Multi-Tenancy & RLS](database.md)                               |
| Understand auth flows, session refresh, route protection, and profiles   | [Authentication, Session Refresh & Profiles](authentication.md)                   |
| Understand organization workflows, invitations, roles, and SMTP delivery | [Organizations, Memberships & Invitations](organizations.md)                      |
| Build or understand organization-scoped projects and future modules      | [Projects & Organization-Scoped Resources](projects.md)                           |
| Understand the product module registry, manifest, and platform contracts | [Product Module Registry & Composition](product-modules.md)                       |
| Understand the commercial catalog, access rules, and access resolver     | [Product Catalog & Organization Product Access](product-catalog-and-access.md)    |
| Configure platform admin bootstrap, role matrix, or audit recovery       | [Platform Administration & Product Operations](platform-administration.md)        |
| Monitor health states, run diagnostics, inspect audits, or recover ops   | [Platform Operations & Readiness Guide](platform-operations.md)                   |
| Understand subscription states, retention, and product-access separation | [Subscription Domain Model](subscription-domain.md)                               |
| Build and run the production Docker container                            | [Development Guide — Docker Build & Run](development.md#4-docker-build--run)      |
| Review why key technical choices were made                               | [Architecture Decision Records](#architecture-decision-records-adrs)              |
| Check mandatory coding, security, and doc-sync rules                     | [Engineering Rules](#engineering-rules)                                           |

---

## Documentation Catalogue

### Core Guides

| Document                                                                       | Audience                | Summary                                                                                  |
| ------------------------------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------- |
| [Repository README](../README.md)                                              | All contributors        | Project overview, technology stack, quickstart commands, and license                     |
| [Architecture Overview](architecture.md)                                       | Architects & developers | Modular monolith design, Nx tags & boundaries, Supabase role, and roadmap                |
| [Development Guide](development.md)                                            | Developers              | Local setup, standalone start, Supabase CLI workflow, testing, and Docker                |
| [Environment & Configuration](environment.md)                                  | Developers & operators  | Public vs `server-only` env validation, URL protocol checks, and strict mode             |
| [Health, Readiness & Diagnostics](health-monitoring.md)                        | Developers & operators  | Liveness vs readiness endpoints, `SELECT 1` probing, timeouts, and redaction             |
| [Database Schema, Multi-Tenancy & RLS](database.md)                            | Developers & architects | Entity model, roles, RLS policies, functions/triggers, and security tests                |
| [Authentication, Session Refresh & Profiles](authentication.md)                | Developers & operators  | Supabase SSR clients, Next.js 16 Proxy, auth flows, route protection, profiles           |
| [Organizations, Memberships & Invitations](organizations.md)                   | Developers & architects | Organization CRUD, role authority, invitation lifecycle, email delivery, scoped profiles |
| [Projects & Organization-Scoped Resources](projects.md)                        | Developers & architects | Project schema, RLS + status guard, active-org resolution, and future module pattern     |
| [Product Module Registry & Composition](product-modules.md)                    | Developers & architects | Static product registry, manifest contract, grouped navigation, and isolation rules      |
| [Product Catalog & Organization Product Access](product-catalog-and-access.md) | Developers & operators  | Product catalog lifecycle, internal vs. commercial modules, org access RLS, and resolver |
| [Platform Administration & Product Operations](platform-administration.md)     | Operators & developers  | Controlled admin bootstrap, role separation, narrow scoped RPCs, audit trail & recovery  |
| [Platform Operations & Readiness Guide](platform-operations.md)                | Operators & SREs        | Health states, registry/catalog diagnostics, filtered audits, playbooks & deployment     |
| [Subscription Domain Model](subscription-domain.md)                            | Architects & developers | Provider-independent subscription lifecycle, RLS, event ledger, and access boundaries    |

### Architecture Decision Records (ADRs)

| ADR                                                                                                                           | Status   | Summary                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| [ADR 0001: Foundation Stack and Monorepo Architecture](decisions/0001-foundation-stack.md)                                    | Accepted | Nx + pnpm workspace, Next.js modular monolith, shared config, local Supabase CLI, non-root Docker                          |
| [ADR 0002: Environment Security & Health Hardening](decisions/0002-environment-and-health-hardening.md)                       | Accepted | `server-only` env isolation, liveness/readiness/diagnostics split, `postgres` `SELECT 1` probe                             |
| [ADR 0003: Identity & Multi-Tenancy Database Foundation](decisions/0003-identity-tenancy-database-foundation.md)              | Accepted | `private` schema helpers, atomic `create_organization` RPC, role enum, and last-owner protection                           |
| [ADR 0004: Organization Invitations & Scoped Member Profiles](decisions/0004-organization-invitations-and-scoped-profiles.md) | Accepted | Hashed invitation tokens, `token_hash` column exclusion, scoped `get_organization_members` RPC, decoupled email delivery   |
| [ADR 0005: Active Organization Preference & Resolution](decisions/0005-active-organization-preference.md)                     | Accepted | Nullable `profiles.active_organization_id`, membership validation trigger, `ON DELETE SET NULL`, server fallback resolver  |
| [ADR 0006: Reference Pattern for Organization-Scoped Resources](decisions/0006-organization-scoped-resource-pattern.md)       | Accepted | Column grants + `guard_*_changes` trigger for mixed-role transitions, active-org creation context, membership verification |
| [ADR 0007: Static Product Module Registry & Composition](decisions/0007-product-module-registry-and-composition.md)           | Accepted | Static module manifests, platform contracts facade, grouped navigation, access & admin isolation boundaries                |
| [ADR 0008: Product Catalog & Organization Product Access](decisions/0008-product-catalog-and-organization-access.md)          | Accepted | Internal vs. commercial modules, read-only client catalog/access RLS, and fail-closed `resolveProductAccess()`             |
| [ADR 0009: Platform Administration & Audit Trail](decisions/0009-platform-administration-and-audit-trail.md)                  | Accepted | Allowlist bootstrap, DB-backed roles, narrow scoped SECURITY DEFINER RPCs, append-only audit trail                         |
| [ADR 0010: Platform Operational Readiness](decisions/0010-platform-operational-readiness.md)                                  | Accepted | Operational health dashboard, bounded audit viewer, read-only access summary & actor RPCs, production fixture guard        |
| [ADR 0011: Subscription Domain Model](decisions/0011-subscription-domain-model.md)                                            | Accepted | Seven-state lifecycle, partial unique open constraint, RESTRICT history retention, read-only RLS + private routines        |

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
