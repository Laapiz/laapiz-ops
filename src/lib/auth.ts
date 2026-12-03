import "server-only";
import { createClient } from "@/lib/supabase/server";

// True when the signed-in user is on the team.
export async function isMember() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const uid = data?.claims?.sub;
  if (!uid) return false;
  const { data: m } = await supabase.from("ops_team").select("user_id").eq("user_id", uid).maybeSingle();
  return !!m;
}
