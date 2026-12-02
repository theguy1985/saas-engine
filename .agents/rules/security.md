# Security Rules

## Core Posture

- **Fail Closed**: Deny access or reject startup whenever configuration, authentication, or authorization checks fail or are incomplete.
- **Validate External Input**: Validate all environment variables, HTTP request bodies, query parameters, and headers with Zod at the system boundary.
- **Centralized Environment Access**: Access `process.env` exclusively inside the centralized environment configuration module (`apps/console/src/lib/env.ts`), separating public (`NEXT_PUBLIC_*`) and server-only variables.

## Client vs. Server Trust Boundaries

- **Never Trust Client Identity/Tenant Claims**: Never trust browser-provided `organizationId`, `userId`, roles, permissions, or subscription/entitlement status. Derive identity and tenant context on the server from verified credentials.
- **Privileged Operations Server-Side Only**: Never expose `SUPABASE_SERVICE_ROLE_KEY` or privileged admin credentials to browser bundles. Never use the service-role key for normal user-facing application operations.
- **No Secret Logging**: Never log credentials, session tokens, API keys, or connection strings containing passwords.
- **Honest Health Reporting**: Never fabricate service health or connectivity statuses; report `"not_configured"` or `"unreachable"` when verification fails.
