"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function markShipped(_: unknown, f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("ops_orders").update({
    status: "shipped", carrier: str(f, "carrier") || null, tracking_number: str(f, "tracking_number") || null,
    shipped_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", str(f, "id"));
  if (error) return { error: error.message };
  revalidatePath("/orders");
  return { ok: "Marked shipped." };
}

export async function addManualOrder(_: unknown, f: FormData) {
  const supabase = await createClient();
  const qty = Number(str(f, "qty") || 1);
  const price = Number(str(f, "unit_price") || 0);
  const { error } = await supabase.rpc("ops_import_order", {
    p: {
      channel_id: str(f, "channel_id"),
      external_order_id: str(f, "external_order_id") || `MANUAL-${Date.now()}`,
      fulfilment: str(f, "fulfilment") || "merchant",
      buyer_name: str(f, "buyer_name"),
      items_total: qty * price,
      lines: [{ external_sku: str(f, "external_sku"), title: str(f, "external_sku"), qty, unit_price: price }],
    },
  });
  if (error) return { error: error.message };
  revalidatePath("/orders");
  return { ok: "Order added." };
}
