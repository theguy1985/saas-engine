# Health, Readiness & Diagnostics Reference

[← Back to Documentation Catalogue](README.md)

The console separates **liveness**, **readiness**, and **internal diagnostics** inside [`apps/console/src/lib/supabase/health.ts`](../apps/console/src/lib/supabase/health.ts) (`server-only`) so operational probes never leak internal topology or credentials.

---

## 1. Three-Tier Health Model

| Concept                  | Interface / Route                        | Audience                                            | Exposed Data                                                                                 |
| ------------------------ | ---------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Liveness**             | `GET /api/health`                        | Load balancers, container orchestrators             | Minimal `{ status: "ok", service: "saas-engine-console" }`                                   |
| **Readiness**            | `GET /api/health/ready`                  | Deployment gates, uptime monitors                   | Overall status + sanitized subsystem states (`ok`, `not_configured`, `unreachable`, `error`) |
| **Internal Diagnostics** | `getInternalDiagnostics()` (server-only) | Server logs & local dev UI (`development` / `test`) | Latency, error categories, configuration flags (redacted in `production` UI)                 |

---

## 2. Public API Endpoints

### `GET /api/health` (Liveness)

Defined in [`apps/console/src/app/api/health/route.ts`](../apps/console/src/app/api/health/route.ts). Always returns `200 OK` with `Cache-Control: no-store` while the Next.js server process is running:

```json
{
  "status": "ok",
  "service": "saas-engine-console"
}
```

Does **not** expose Node.js version, hostnames, ports, environment variable names, or errors.

### `GET /api/health/ready` (Readiness)

Defined in [`apps/console/src/app/api/health/ready/route.ts`](../apps/console/src/app/api/health/ready/route.ts). Evaluates configuration, Supabase Auth API, and PostgreSQL readiness:

```json
{
  "status": "ready",
  "checks": {
    "configuration": "ok",
    "supabase_auth": "ok",
    "database": "ok"
  }
}
```

#### Readiness Status & HTTP Status Mapping

| Overall `status` | HTTP Code | Condition                                                                                                                |
| ---------------- | --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `"ready"`        | `200`     | `configuration`, `supabase_auth`, and `database` are all `"ok"`                                                          |
| `"degraded"`     | `200`     | `configuration` is `"ok"`, no check failed, and one or more optional services are `"not_configured"`                     |
| `"unhealthy"`    | `503`     | `configuration` is `"error"` OR any configured dependency (`supabase_auth` / `database`) is `"unreachable"` or `"error"` |

---

## 3. Probe Behavior & Timeouts

- **Supabase Auth API (`supabase_auth`)**: Sends a `GET` request to `${supabaseUrl}/auth/v1/health` with the public `apikey` header (never the service-role key).
- **PostgreSQL Database (`database`)**: When `DATABASE_URL` is configured, executes an authenticated `SELECT 1` query using the zero-dependency `postgres` client (`max: 1`, `connect_timeout: 2`) and always closes the connection in `finally`.
- **TCP-Only Reachability Helper**: `probePostgresEndpointReachability()` is kept isolated from readiness and labeled `"PostgreSQL endpoint reachable"` so a raw TCP socket check is never confused with an authenticated SQL query.
- **Bounded Timeouts & Cleanup**: Every network or database probe uses `runWithTimeout()` (default `2500ms`) with an `AbortController`, clears timers in `finally`, honors `request.signal` cancellation, and avoids unhandled promise rejections.
- **Sanitized Logging**: Probe failures log only `{ subsystem, category, latencyMs }` via `console.warn`, where `category` is one of `timeout`, `connection_refused`, `auth_failed`, `http_error`, `invalid_config`, or `unknown_error` — never credentials or connection strings.

---

## 4. Console UI Redaction (`/`, `/status`)

In `development` and `test`, the `/` and `/status` pages display measured probe latency and local setup hints. In `production` (until Milestone 02 adds authenticated admin authorization), latency, `DATABASE_URL` presence, and detailed diagnostic messages are redacted from rendered HTML.
