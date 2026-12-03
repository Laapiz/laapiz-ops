"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";


async function afterStockChange(productIds?: string[]) {
  try { const { pushStock } = await import("@/lib/channels/sync"); await pushStock(productIds); } catch { /* shown on the Channels page */ }
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => {
  const v = str(f, k);
  return v === "" ? null : Number(v);
};

export async function createProduct(_: unknown, f: FormData) {
  const supabase = await createClient();
  const sku = str(f, "sku");
  if (!sku) return { error: "SKU is required." };
  const { data, error } = await supabase
    .from("ops_products")
    .insert({ sku, title: str(f, "title"), barcode: str(f, "barcode") || null, brand: str(f, "brand"), reorder_level: num(f, "reorder_level") ?? 0 })
    .select("id")
    .single();
  if (error) return { error: error.code === "23505" ? `SKU ${sku} already exists.` : error.message };

  const opening = num(f, "opening_stock");
  if (opening && data) {
    const { error: mErr } = await supabase.from("ops_stock_movements").insert({
      product_id: data.id, qty_change: opening, reason: "purchase", unit_cost: num(f, "unit_cost") ?? 0, note: "Opening stock",
    });
    if (mErr) return { error: mErr.message };
  }
  revalidatePath("/products");
  return { ok: `Added ${sku}.` };
}

export async function adjustStock(_: unknown, f: FormData) {
  const supabase = await createClient();
  const qty = Math.trunc(num(f, "qty") ?? 0);
  if (!qty) return { error: "Enter a non-zero amount, e.g. 5 or -2." };
  const { error } = await supabase.from("ops_stock_movements").insert({
    product_id: str(f, "product_id"), qty_change: qty, reason: str(f, "reason") || "adjustment", note: str(f, "note"),
  });
  if (error) return { error: error.message };
  await afterStockChange([str(f, "product_id")]);
  revalidatePath("/products");
  return { ok: "Stock updated." };
}

export async function saveListing(_: unknown, f: FormData) {
  const supabase = await createClient();
  const row = {
    product_id: str(f, "product_id"),
    channel_id: str(f, "channel_id"),
    external_sku: str(f, "external_sku"),
    external_id: str(f, "external_id") || null,
    fulfilment: str(f, "fulfilment") || "merchant",
    units_per_listing: num(f, "units_per_listing") ?? 1,
    price: num(f, "price"),
  };
  if (!row.external_sku) return { error: "Channel SKU is required." };
  const { error } = await supabase.from("ops_listings").upsert(row, { onConflict: "channel_id,external_sku" });
  if (error) return { error: error.message };
  await afterStockChange([row.product_id]);
  revalidatePath(`/products/${row.product_id}`);
  return { ok: "Listing saved." };
}

export async function removeListing(f: FormData) {
  const supabase = await createClient();
  await supabase.from("ops_listings").delete().eq("id", str(f, "id"));
  revalidatePath(`/products/${str(f, "product_id")}`);
}

export async function updateProduct(_: unknown, f: FormData) {
  const supabase = await createClient();
  const id = str(f, "id");
  const { error } = await supabase.from("ops_products").update({
    title: str(f, "title"), barcode: str(f, "barcode") || null, brand: str(f, "brand"),
    reorder_level: num(f, "reorder_level") ?? 0, updated_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/products/${id}`);
  return { ok: "Saved." };
}
