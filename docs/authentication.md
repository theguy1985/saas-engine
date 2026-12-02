# Authentication, Session Refresh & User Profiles

[← Back to Documentation Catalogue](README.md)

This guide documents the **Milestone 02.2** authentication and user profile implementation in `apps/console` (`@saas-engine/console`), built on **Supabase Auth (`@supabase/ssr`)**, **Next.js 16 App Router**, **Zod**, and the **Milestone 02.1** PostgreSQL RLS schema.

> **Scope Note:** Email/password authentication, email confirmation callback handling, password recovery, Next.js 16 Proxy session refresh, route protection, and personal profile management (`display_name`, `avatar_url`) are implemented. Organization creation UI, workspace switching, invitations, OAuth providers, MFA, and billing remain out of scope for subsequent milestones.

---

## 1. Authentication Architecture

Authentication logic is separated from UI components under `apps/console/src/lib/auth/` and `apps/console/src/lib/profiles/`:

| Layer                   | Location                                                                                                             | Responsibility                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Browser Client          | [`apps/console/src/lib/supabase/client.ts`](../apps/console/src/lib/supabase/client.ts)                              | Typed browser client using `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` only. |
| Server Client           | [`apps/console/src/lib/supabase/server.ts`](../apps/console/src/lib/supabase/server.ts)                              | `server-only` SSR client using Next.js `cookies()`, `SUPABASE_SERVER_URL`, and the publishable key.    |
| Proxy Session Refresh   | [`apps/console/src/proxy.ts`](../apps/console/src/proxy.ts), [`proxy.ts`](../apps/console/src/lib/supabase/proxy.ts) | Next.js 16 `proxy()` integration refreshing expired sessions and enforcing route-level redirects.      |
| Schemas & Error Mapping | [`schemas.ts`](../apps/console/src/lib/auth/schemas.ts), [`errors.ts`](../apps/console/src/lib/auth/errors.ts)       | Strict Zod validation and safe, non-enumerating error messages.                                        |
| Redirect Validation     | [`redirects.ts`](../apps/console/src/lib/auth/redirects.ts)                                                          | Route classification and `sanitizeRedirectPath()` open-redirect/loop protection.                       |
| Server Verification     | [`server.ts`](../apps/console/src/lib/auth/server.ts)                                                                | `getCurrentUser()` and `requireAuthenticatedUser()` backed by `supabase.auth.getUser()`.               |
| Server Actions          | [`actions.ts`](../apps/console/src/lib/auth/actions.ts)                                                              | `signInAction`, `signUpAction`, `forgotPasswordAction`, `resetPasswordAction`, and `signOutAction`.    |
| Profile Logic           | [`apps/console/src/lib/profiles/`](../apps/console/src/lib/profiles/server.ts)                                       | RLS-enforced profile reads and `updateProfileAction` (`display_name`, `avatar_url` only).              |
| Confirmation Callback   | [`route.ts`](../apps/console/src/app/auth/callback/route.ts)                                                         | Exchanges PKCE `code` or `token_hash` + `type` OTP tokens and validates `next` before redirecting.     |

---

## 2. Browser vs. Server Supabase Clients

- **`createSupabaseBrowserClient()`**: Uses `@supabase/ssr`'s `createBrowserClient<Database>` with `getPublicEnv()`. It never imports `env.server.ts` or accesses `SUPABASE_SERVICE_ROLE_KEY`.
- **`createSupabaseServerClient()`**: Guarded with `import "server-only"`, uses `@supabase/ssr`'s `createServerClient<Database>` bound to Next.js's async `cookies()` store, and reads `SUPABASE_SERVER_URL ?? NEXT_PUBLIC_SUPABASE_URL` with the publishable key only. Normal user-facing and profile requests never use the service-role key.

---

## 3. Session Refresh Behavior (`src/proxy.ts`)

Next.js 16 uses `apps/console/src/proxy.ts` (`export async function proxy(request)`) instead of `middleware.ts`.

1. **Matcher Exclusions**: `_next/static`, `_next/image`, `favicon.ico`, `icon.svg`, common static image extensions, and `/api/health*` are excluded so health probes and static assets remain fast and stateless.
2. **Avoid Unnecessary Auth Requests**: On public routes where no `sb-*-auth-token*` cookie is present, `updateSupabaseSession()` skips calling Supabase Auth completely.
3. **Token Refresh & Cookie Propagation**: When a Supabase auth cookie is present (or on protected routes), `updateSupabaseSession()` calls `supabase.auth.getUser()` to verify authenticity with Supabase Auth and refresh expired tokens, copying updated cookies onto both `request.cookies` (for downstream Server Components) and the outgoing `NextResponse` (with `sameSite: "lax"` and `secure: true` on HTTPS requests).
4. **Never Trust Session Alone**: Proxy checks are paired with server-side `requireAuthenticatedUser()` (`auth.getUser()`) in protected Server Components and Server Actions.

---

## 4. Required Environment Variables

Full reference in [Environment & Configuration](environment.md). For authentication and profiles:

- `NEXT_PUBLIC_APP_URL` — Base URL used to construct confirmation and recovery `emailRedirectTo` / `redirectTo` callback URLs (default: `http://localhost:3000`).
- `NEXT_PUBLIC_SUPABASE_URL` — Public Supabase project URL (`http://127.0.0.1:54321` locally).
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`) — Public client key.
- `SUPABASE_SERVER_URL` (optional) — Server-only override URL (e.g., inside Docker networks).

`SUPABASE_SERVICE_ROLE_KEY` is never exposed to browser bundles and is never used for authentication or profile operations.

---

## 5. Local Email Confirmation & Password Recovery Workflows

### Email Confirmation

- `signUpAction` sends `display_name` metadata (never organization roles) and sets `emailRedirectTo` to `<NEXT_PUBLIC_APP_URL>/auth/callback?next=/dashboard`.
- In `supabase/config.toml`, `enable_confirmations = false` is set for convenience in local development, so `signUp` returns an active session immediately and redirects to `/dashboard`.
- When email confirmation is enabled (such as production or when toggling `enable_confirmations = true`), `signUp` returns `session: null` and the UI displays confirmation instructions. In local development, confirmation and recovery emails are captured by **Mailpit** at `http://127.0.0.1:54324`.
- Clicking the email link hits `GET /auth/callback`, which exchanges `code` (`exchangeCodeForSession`) or `token_hash` + `type` (`verifyOtp`), validates `next` with `sanitizeRedirectPath()`, and redirects to `/dashboard?status=email_confirmed` (or `/auth/error` on expired/invalid links).

### Password Recovery

1. User submits `/auth/forgot-password` -> `forgotPasswordAction` calls `supabase.auth.resetPasswordForEmail(email, { redirectTo: "<appUrl>/auth/callback?next=/auth/reset-password" })`.
2. Regardless of whether the email exists, the UI displays a generic confirmation message (only rate limits are surfaced).
3. Following the recovery link from Mailpit/email exchanges the recovery token at `/auth/callback` and lands on `/auth/reset-password` with an active recovery session.
4. `resetPasswordAction` verifies `supabase.auth.getUser()`, validates the new password with Zod, calls `supabase.auth.updateUser({ password })`, and redirects to `/dashboard?status=password_updated`. If the recovery link is missing or expired, `/auth/reset-password` displays a recovery prompt linking back to `/auth/forgot-password`.

---

## 6. Route Protection

- **Protected routes (`/dashboard`, `/profile`)**: Redirected to `/auth/sign-in?next=<safePath>` in `src/proxy.ts` and additionally verified server-side via `requireAuthenticatedUser()` (`auth.getUser()`).
- **Guest-only auth routes (`/auth/sign-in`, `/auth/sign-up`, `/auth/forgot-password`)**: Signed-in users are redirected to the sanitized `next` destination (default `/dashboard`).
- **Explicit public routes**: `/`, `/status`, `/api/health`, `/api/health/ready`, `/auth/callback`, `/auth/reset-password`, `/auth/error`.
- **Open-redirect protection**: `sanitizeRedirectPath()` rejects external URLs, `//` protocol-relative paths, backslashes, control characters, and callback/guest-route loops.

---

## 7. Profile Management

- Profiles live in `public.profiles` and are provisioned automatically on signup by the Milestone 02.1 PostgreSQL trigger (`private.handle_new_user()`). No duplicate application-level provisioning exists.
- `/profile` loads the row via `getCurrentUserProfile()` (`supabase.from("profiles").select(...).eq("id", user.id).maybeSingle()`), handling missing profile rows without crashing.
- `updateProfileAction` validates `displayName` (`<= 120` chars, blank -> `null`) and `avatarUrl` (`http://` / `https://` only, `<= 2048` chars, blank -> `null`), derives `user.id` strictly from `supabase.auth.getUser()`, and updates only `display_name` and `avatar_url`. Profile `id`, timestamps, memberships, and roles remain protected by PostgreSQL RLS and column-level grants.

---

## 8. Running Authentication Tests

```bash
# Unit tests (Zod schemas, redirect sanitization, error mapping, security boundaries)
pnpm test

# Real local Supabase Auth + Mailpit recovery + Proxy + Profile RLS integration tests
pnpm test:db

# Playwright end-to-end tests (routes, redirects, open-redirect checks, and live browser auth flow when Supabase is ready)
pnpm test:e2e
```
