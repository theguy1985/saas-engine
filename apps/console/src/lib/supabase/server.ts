import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { Database } from "@/types/database.types";
import { getPublicEnv } from "../env";
import { getServerEnv } from "../env.server";

/**
 * Creates a request-scoped Supabase client for Server Components, Server Actions,
 * and Route Handlers. Uses only the publishable/anon key (never the service-role key).
 * Returns null when Supabase environment variables are not configured.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient<Database> | null> {
  const publicEnv = getPublicEnv();
  const serverEnv = getServerEnv();

  const supabaseUrl = serverEnv.supabaseServerUrl ?? publicEnv.supabase.url;
  const publishableKey = publicEnv.supabase.publishableKey;

  if (!supabaseUrl || !publishableKey) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient<Database>(supabaseUrl, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Setting cookies from a Server Component is a no-op; Route Handlers/Proxy handle writes.
        }
      },
    },
  });
}
