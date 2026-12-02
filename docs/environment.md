# Environment & Configuration Reference

[← Back to Documentation Catalogue](README.md)

SaaS Engine validates all environment variables with **Zod** at the system boundary and strictly separates browser-safe configuration from server-only secrets.

---

## 1. Public vs. Server-Only Module Boundary

`process.env` is accessed exclusively inside two centralized modules in `apps/console/src/lib/`:

| Module                                                   | Import Guard                                   | Exports                                                             | Allowed Consumers                                    |
| -------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------- |
| [`env.ts`](../apps/console/src/lib/env.ts)               | Browser-safe (`NEXT_PUBLIC_*` only)            | `parsePublicEnv`, `getPublicEnv`, `isHttpUrl`, `EnvValidationError` | Server Components, Client Components, Route Handlers |
| [`env.server.ts`](../apps/console/src/lib/env.server.ts) | `import "server-only"` + `typeof window` check | `parseServerEnv`, `getServerEnv`, `isPostgresUrl`                   | Server Components, Route Handlers, server utilities  |

Importing `env.server.ts` from a Client Component fails at build time via Next.js's `server-only` package condition.

---

## 2. Environment Variables

Copy [`.env.example`](../.env.example) to `apps/console/.env.local` for local Next.js development (or root `.env` for Docker Compose). Empty strings (`""` or whitespace-only) are treated as unset.

### Public Variables (Browser-Safe)

| Variable                               | Required         | Validation & Default                                           | Notes                                                                           |
| -------------------------------------- | ---------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `NODE_ENV`                             | Managed          | `development \| test \| production` (default: `development`)   | Managed automatically by Next.js/Vitest/Docker — do **not** set in `.env.local` |
| `NEXT_PUBLIC_APP_NAME`                 | No               | Non-empty string (default: `"SaaS Engine"`)                    | Console display name                                                            |
| `NEXT_PUBLIC_APP_URL`                  | Strict prod only | `http://` or `https://` URL (default: `http://localhost:3000`) | Required when `strict: true` in production                                      |
| `NEXT_PUBLIC_SUPABASE_URL`             | Paired / Strict  | `http://` or `https://` URL                                    | Must be paired with a Supabase key                                              |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Paired / Strict  | Non-empty string                                               | Preferred Supabase public client key                                            |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`        | Fallback only    | Non-empty string                                               | Legacy fallback when publishable key is omitted                                 |

### Server-Only Variables (Never Prefix with `NEXT_PUBLIC_`)

| Variable                    | Required         | Validation & Default                                                  | Notes                                                                                                       |
| --------------------------- | ---------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `SUPABASE_SERVER_URL`       | No               | `http://` or `https://` URL                                           | Optional server-side override (e.g. `http://host.docker.internal:54321`)                                    |
| `DATABASE_URL`              | Strict prod only | `postgres://` or `postgresql://` URL with non-empty host              | Used by server health `SELECT 1` checks                                                                     |
| `SUPABASE_SERVICE_ROLE_KEY` | No               | Non-empty string                                                      | Reserved for future trusted server workflows; **never** exposed in `ServerEnv` or client code               |
| `STRICT_ENV_VALIDATION`     | No               | `"true" \| "false"` (default: `"false"`)                              | Enables strict production enforcement when `NODE_ENV=production`                                            |
| `MAILPIT_URL`               | No               | `http://` or `https://` URL                                           | Local Mailpit HTTP API URL for invitation delivery (defaults to `http://127.0.0.1:54324` in non-production) |
| `EMAIL_FROM`                | With `SMTP_HOST` | Non-empty string (default: `SaaS Engine <noreply@saas-engine.local>`) | Sender header for organization invitation emails                                                            |
| `SMTP_HOST`                 | Prod SMTP        | Non-empty string                                                      | Production SMTP server hostname for invitation email delivery                                               |
| `SMTP_PORT`                 | No               | Integer `1..65535` (default: `587`)                                   | SMTP server port (`465` defaults to implicit TLS; `587` uses `STARTTLS`)                                    |
| `SMTP_SECURE`               | No               | `"true" \| "false"`                                                   | Explicit TLS toggle (defaults to `true` when `SMTP_PORT=465`, else `false`)                                 |
| `SMTP_USER`                 | With `SMTP_PASS` | Non-empty string                                                      | SMTP authentication username (must be paired with `SMTP_PASS`)                                              |
| `SMTP_PASS`                 | With `SMTP_USER` | Non-empty string                                                      | SMTP authentication password (server-only; never exposed to browser bundles or errors)                      |
| `MAILPIT_URL`               | No               | `http://` or `https://` URL                                           | Local Mailpit HTTP API URL for invitation delivery (defaults to `http://127.0.0.1:54324` in non-production) |
| `EMAIL_FROM`                | With `SMTP_HOST` | Non-empty string (default: `SaaS Engine <noreply@saas-engine.local>`) | Sender header for organization invitation emails                                                            |
| `SMTP_HOST`                 | Prod SMTP        | Non-empty string                                                      | Production SMTP server hostname for invitation email delivery                                               |
| `SMTP_PORT`                 | No               | Integer `1..65535` (default: `587`)                                   | SMTP server port (`465` defaults to implicit TLS; `587` uses `STARTTLS`)                                    |
| `SMTP_SECURE`               | No               | `"true" \| "false"`                                                   | Explicit TLS toggle (defaults to `true` when `SMTP_PORT=465`, else `false`)                                 |
| `SMTP_USER`                 | With `SMTP_PASS` | Non-empty string                                                      | SMTP authentication username (must be paired with `SMTP_PASS`)                                              |
| `SMTP_PASS`                 | With `SMTP_USER` | Non-empty string                                                      | SMTP authentication password (server-only; never exposed to browser bundles or errors)                      |

---

## 3. Validation Rules & Security Guarantees

- **URL Protocol Enforcement**:
  - Application and Supabase URLs accept only `http:` and `https:` (`ftp:`, `javascript:`, `file:`, etc. are rejected).
  - `DATABASE_URL` accepts only `postgres:` and `postgresql:` with a valid host.
- **No Partial Supabase Configuration**: Setting `NEXT_PUBLIC_SUPABASE_URL` without a key (or a key without the URL) always fails validation with `EnvValidationError`.
- **Unconfigured Local Mode**: When both Supabase URL and key are unset, `getPublicEnv()` returns `supabase.configured = false` so the console starts cleanly and reports `"Not configured"`.
- **Strict Production Mode**: When `NODE_ENV === "production"` and `STRICT_ENV_VALIDATION === "true"` (or `{ strict: true }`), missing `NEXT_PUBLIC_APP_URL`, Supabase public config, or `DATABASE_URL` fails closed with `EnvValidationError`.
- **Secret-Safe Errors & Return Values**:
  - `getServerEnv()` returns `hasServiceRoleKey: boolean`, never the raw key string.
  - `EnvValidationError` outputs only field paths and validation messages, never raw input values or connection strings.
