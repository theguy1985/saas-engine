import "server-only";

import type { Tables } from "@/types/database.types";
import { requireAuthenticatedUser, type AuthenticatedUser } from "../auth/server";
import { createSupabaseServerClient } from "../supabase/server";

export type UserProfile = Pick<
  Tables<"profiles">,
  "id" | "display_name" | "avatar_url" | "created_at" | "updated_at"
>;

export interface CurrentUserProfileResult {
  user: AuthenticatedUser;
  profile: UserProfile | null;
}

/**
 * Loads the currently authenticated user and their `public.profiles` row
 * through the RLS-enforced server Supabase client.
 */
export async function getCurrentUserProfile(
  returnTo: string = "/profile",
): Promise<CurrentUserProfileResult> {
  const user = await requireAuthenticatedUser(returnTo);
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { user, profile: null };
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, avatar_url, created_at, updated_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    return { user, profile: null };
  }

  return { user, profile: data };
}
