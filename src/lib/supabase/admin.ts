import "server-only";
import { createClient } from "@supabase/supabase-js";

// Server-only client for background work (webhooks, sync). Bypasses row level security.
export function adminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY isn't set in Vercel.");
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false } });
}
