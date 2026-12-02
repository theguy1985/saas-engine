import "server-only";

import { redirect } from "next/navigation";
import { getPublicEnv } from "../env";
import { createSupabaseServerClient } from "../supabase/server";
import { buildSignInRedirectUrl } from "./redirects";

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  emailConfirmedAt: string | null;
}

export interface AuthConfigurationState {
  configured: boolean;
  appUrl: string;
}

export function getAuthConfigurationState(): AuthConfigurationState {
  const publicEnv = getPublicEnv();
  return {
    configured: publicEnv.supabase.configured,
    appUrl: publicEnv.appUrl,
  };
}

/**
 * Resolves the currently authenticated user strictly through Supabase Auth's
 * server-verified `auth.getUser()` call. Returns null when unauthenticated or
 * when Supabase is unconfigured.
 */
export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return null;
  }

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return null;
    }

    return {
      id: data.user.id,
      email: data.user.email ?? null,
      emailConfirmedAt: data.user.email_confirmed_at ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Enforces authentication for protected Server Components and pages.
 * Redirects unauthenticated callers to sign-in while preserving a safe return path.
 */
export async function requireAuthenticatedUser(returnTo?: string): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(buildSignInRedirectUrl(returnTo));
  }
  return user;
}
