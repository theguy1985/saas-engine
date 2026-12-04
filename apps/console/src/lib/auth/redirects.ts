import { getRegisteredProductBaseRoutes } from "../platform/registry";

export const DEFAULT_AUTHENTICATED_REDIRECT = "/dashboard";
export const SIGN_IN_PATH = "/auth/sign-in";
export const SIGN_UP_PATH = "/auth/sign-up";
export const FORGOT_PASSWORD_PATH = "/auth/forgot-password";
export const RESET_PASSWORD_PATH = "/auth/reset-password";
export const AUTH_CALLBACK_PATH = "/auth/callback";
export const AUTH_ERROR_PATH = "/auth/error";

export const CORE_PROTECTED_ROUTE_PREFIXES = [
  "/dashboard",
  "/profile",
  "/organizations",
  "/products",
  "/platform-admin",
] as const;

export const PROTECTED_ROUTE_PREFIXES = [
  ...CORE_PROTECTED_ROUTE_PREFIXES,
  ...getRegisteredProductBaseRoutes(),
] as const;

export const GUEST_ONLY_AUTH_ROUTES = [SIGN_IN_PATH, SIGN_UP_PATH, FORGOT_PASSWORD_PATH] as const;

export const EXPLICIT_PUBLIC_ROUTES = [
  "/",
  "/status",
  "/api/health",
  "/api/health/ready",
  AUTH_CALLBACK_PATH,
  RESET_PASSWORD_PATH,
  AUTH_ERROR_PATH,
] as const;

function hasUnsafeRedirectCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

function matchesRoutePrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Returns true when the pathname belongs to an authenticated-only route.
 */
export function isProtectedRoute(pathname: string): boolean {
  const dynamicRoutes = [...CORE_PROTECTED_ROUTE_PREFIXES, ...getRegisteredProductBaseRoutes()];
  return dynamicRoutes.some((prefix) => matchesRoutePrefix(pathname, prefix));
}

/**
 * Returns true when the pathname is a guest-only auth screen that signed-in users
 * should be redirected away from.
 */
export function isGuestOnlyAuthRoute(pathname: string): boolean {
  return GUEST_ONLY_AUTH_ROUTES.some((route) => matchesRoutePrefix(pathname, route));
}

/**
 * Validates and normalizes an internal redirect path to prevent open redirects and loops.
 * Always returns an internal relative path (pathname + search + hash) starting with a single `/`.
 */
export function sanitizeRedirectPath(
  candidate: string | null | undefined,
  fallback: string = DEFAULT_AUTHENTICATED_REDIRECT,
): string {
  if (typeof candidate !== "string") {
    return fallback;
  }

  const trimmed = candidate.trim();
  if (
    trimmed.length === 0 ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    hasUnsafeRedirectCharacters(trimmed)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (parsed.origin !== "http://localhost") {
      return fallback;
    }

    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
      return fallback;
    }

    // Never redirect back into auth callback or guest-only auth screens after sign-in.
    if (
      matchesRoutePrefix(parsed.pathname, AUTH_CALLBACK_PATH) ||
      isGuestOnlyAuthRoute(parsed.pathname)
    ) {
      return fallback;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Builds the sign-in redirect URL, preserving a safe internal `next` return destination.
 */
export function buildSignInRedirectUrl(returnTo?: string | null): string {
  const safeNext = sanitizeRedirectPath(returnTo, "");
  if (safeNext === "") {
    return SIGN_IN_PATH;
  }

  const params = new URLSearchParams({ next: safeNext });
  return `${SIGN_IN_PATH}?${params.toString()}`;
}
