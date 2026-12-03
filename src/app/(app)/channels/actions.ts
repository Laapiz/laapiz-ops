"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export async function saveChannel(_: unknown, f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("ops_channels").update({
    enabled: f.get("enabled") === "on",
    default_fee_percent: Number(f.get("default_fee_percent") ?? 0),
    default_fixed_fee: Number(f.get("default_fixed_fee") ?? 0),
    updated_at: new Date().toISOString(),
  }).eq("id", String(f.get("id")));
  if (error) return { error: error.message };
  revalidatePath("/channels");
  return { ok: "Saved." };
}
