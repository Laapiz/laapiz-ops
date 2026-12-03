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

type Result = { ok?: string; error?: string };

async function guard<T>(fn: () => Promise<T>, done: (v: T) => string): Promise<Result> {
  const { isMember } = await import("@/lib/auth");
  if (!(await isMember())) return { error: "Sign in first." };
  try { return { ok: done(await fn()) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}

export async function shopifySyncOrders() {
  const { syncShopifyOrders } = await import("@/lib/channels/sync");
  const r = await guard(syncShopifyOrders, (n) => `Checked Shopify: ${n} new or updated order(s).`);
  revalidatePath("/channels"); revalidatePath("/orders");
  return r;
}

export async function shopifyPushStock() {
  const { pushStock } = await import("@/lib/channels/sync");
  const r = await guard(() => pushStock(), (n) => (n ? `Sent stock for ${n} listing(s) to Shopify.` : "Nothing sent. Tick Send stock and import or link products first."));
  revalidatePath("/channels");
  return r;
}

export async function shopifyImportProducts() {
  const { importShopifyProducts } = await import("@/lib/channels/sync");
  const r = await guard(importShopifyProducts, (x) => `Shopify: ${x.created} new product(s), ${x.linked} linked, ${x.skipped} skipped (no SKU).`);
  revalidatePath("/channels"); revalidatePath("/products");
  return r;
}
