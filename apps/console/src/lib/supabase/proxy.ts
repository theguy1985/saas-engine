import "server-only";

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database.types";
import {
  buildSignInRedirectUrl,
  DEFAULT_AUTHENTICATED_REDIRECT,
  isGuestOnlyAuthRoute,
  isProtectedRoute,
  sanitizeRedirectPath,
} from "../auth/redirects";
import { getPublicEnv } from "../env";
import { getServerEnv } from "../env.server";

function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((cookie) => cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token"));
}

function isHttpsRequest(request: NextRequest, appUrl: string): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim() === "https";
  }
  return request.nextUrl.protocol === "https:" || appUrl.startsWith("https://");
}

function copyCookies(source: NextResponse, target: NextResponse): void {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
}

/**
 * Refreshes expired Supabase sessions via Next.js 16 Proxy and enforces
 * server-side route protection for protected and guest-only auth routes.
 */
export async function updateSupabaseSession(request: NextRequest): Promise<NextResponse> {
  const publicEnv = getPublicEnv();
  const serverEnv = getServerEnv();
  const supabaseUrl = serverEnv.supabaseServerUrl ?? publicEnv.supabase.url;
  const publishableKey = publicEnv.supabase.publishableKey;

  const { pathname, search } = request.nextUrl;
  const protectedRoute = isProtectedRoute(pathname);
  const guestOnlyRoute = isGuestOnlyAuthRoute(pathname);

  if (!supabaseUrl || !publishableKey) {
    if (protectedRoute) {
      const redirectUrl = new URL(buildSignInRedirectUrl(`${pathname}${search}`), request.url);
      return NextResponse.redirect(redirectUrl);
    }
    return NextResponse.next({ request });
  }

  // Avoid unnecessary Supabase Auth round-trips on public routes when no auth cookie is present.
  if (!protectedRoute && !hasSupabaseAuthCookie(request)) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });
  const secureCookie = isHttpsRequest(request, publicEnv.appUrl);

  const supabase = createServerClient<Database>(supabaseUrl, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        supabaseResponse = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, {
            ...options,
            sameSite: options?.sameSite ?? "lax",
            secure: options?.secure ?? secureCookie,
          });
        }
      },
    },
  });

  // Always verify user authenticity with getUser() rather than trusting raw cookie/session payloads.
  let user = null;
  try {
    const { data } = await supabase.auth.getUser();
    user = data.user;
  } catch {
    user = null;
  }

  if (!user && protectedRoute) {
    const redirectUrl = new URL(buildSignInRedirectUrl(`${pathname}${search}`), request.url);
    const redirectResponse = NextResponse.redirect(redirectUrl);
    copyCookies(supabaseResponse, redirectResponse);
    return redirectResponse;
  }

  if (user && guestOnlyRoute) {
    const safeNext = sanitizeRedirectPath(
      request.nextUrl.searchParams.get("next"),
      DEFAULT_AUTHENTICATED_REDIRECT,
    );
    const redirectUrl = new URL(safeNext, request.url);
    const redirectResponse = NextResponse.redirect(redirectUrl);
    copyCookies(supabaseResponse, redirectResponse);
    return redirectResponse;
  }

  return supabaseResponse;
}
