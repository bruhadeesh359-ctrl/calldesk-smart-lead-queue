import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "@/lib/env";

let cachedAdminClient: SupabaseClient | null = null;

/**
 * Returns a lazily-initialized, server-only Supabase client configured with
 * `SUPABASE_URL` and `SUPABASE_SECRET_KEY`.
 *
 * Security notes:
 * - Guarded with `import "server-only"` so importing in Client Components fails
 *   at build time.
 * - Never echoes environment variable values in errors or logs.
 * - Disables session persistence and auto-refresh for stateless server handlers.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (cachedAdminClient) {
    return cachedAdminClient;
  }

  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = getSupabaseEnv();

  cachedAdminClient = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        "X-Client-Info": "calldesk-server",
      },
    },
  });

  return cachedAdminClient;
}
