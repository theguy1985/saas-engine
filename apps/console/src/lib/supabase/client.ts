import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { getPublicEnv } from "../env";

/**
 * Creates a browser-safe Supabase client using only the public URL and publishable key.
 * Returns null when Supabase environment variables are not configured.
 */
export function createSupabaseBrowserClient(): SupabaseClient<Database> | null {
  const env = getPublicEnv();
  if (!env.supabase.configured || !env.supabase.url || !env.supabase.publishableKey) {
    return null;
  }

  return createBrowserClient<Database>(env.supabase.url, env.supabase.publishableKey);
}
