import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import * as shopify from "./shopify";

type Db = ReturnType<typeof adminClient>;

async function setChannel(db: Db, id: string, patch: Record<string, unknown>) {
  await db.from("ops_channels").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
}

// Save one channel order and update stock on every channel.
export async function importOrder(order: ReturnType<typeof shopify.toOpsOrder>) {
  const db = adminClient();
  const { data: orderId, error } = await db.rpc("ops_import_order", { p: order });
  if (error) throw new Error(error.message);
  const { data: lines } = await db.from("ops_order_lines").select("product_id").eq("order_id", orderId);
  await pushStock((lines ?? []).map((l) => l.product_id).filter(Boolean) as string[]);
  return orderId as string;
}

export async function syncShopifyOrders() {
  const db = adminClient();
  const { data: ch } = await db.from("ops_channels").select("last_order_sync_at").eq("id", "shopify").single();
  const since = ch?.last_order_sync_at ?? new Date(Date.now() - 30 * 864e5).toISOString();
  const startedAt = new Date().toISOString();
  try {
    const orders = await shopify.fetchOrdersSince(since);
    const touched = new Set<string>();
    for (const o of orders) {
      const { data: orderId, error } = await db.rpc("ops_import_order", { p: shopify.toOpsOrder(o) });
      if (error) throw new Error(`${o.name}: ${error.message}`);
      const { data: lines } = await db.from("ops_order_lines").select("product_id").eq("order_id", orderId);
      (lines ?? []).forEach((l) => l.product_id && touched.add(l.product_id));
    }
    await setChannel(db, "shopify", { status: "connected", last_order_sync_at: startedAt, last_error: null });
    await pushStock([...touched]);
    return orders.length;
  } catch (e) {
    await setChannel(db, "shopify", { status: "error", last_error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

// Send available stock (stock on hand ÷ units per listing) to the channels.
// Only runs for channels with "Sync on", and only for listings you ship yourself.
export async function pushStock(productIds?: string[]) {
  if (productIds && !productIds.length) return 0;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return 0;
  const db = adminClient();
  const { data: ch } = await db.from("ops_channels").select("id, enabled, status").eq("id", "shopify").single();
  if (!ch?.enabled || ch.status === "not_connected") return 0;

  let q = db.from("ops_listings")
    .select("id, inventory_item_id, units_per_listing, ops_products(stock_on_hand)")
    .eq("channel_id", "shopify").eq("active", true).eq("fulfilment", "merchant").not("inventory_item_id", "is", null);
  if (productIds) q = q.in("product_id", productIds);
  const { data: listings } = await q;
  const items = (listings ?? []).map((l) => {
    const stock = (l.ops_products as unknown as { stock_on_hand: number } | null)?.stock_on_hand ?? 0;
    return { id: l.id, inventoryItemId: l.inventory_item_id as string, quantity: Math.floor(Math.max(stock, 0) / l.units_per_listing) };
  });
  try {
    await shopify.setAvailable(items);
    const now = new Date().toISOString();
    for (const i of items) await db.from("ops_listings").update({ last_pushed_qty: i.quantity, last_pushed_at: now }).eq("id", i.id);
    await setChannel(db, "shopify", { last_stock_push_at: now, last_error: null });
    return items.length;
  } catch (e) {
    await setChannel(db, "shopify", { status: "error", last_error: e instanceof Error ? e.message : String(e) });
    return 0;
  }
}

// Bring Shopify variants in as products and listings (matched by SKU, then barcode).
// New products start with the stock Shopify currently shows, so nothing is wiped.
export async function importShopifyProducts() {
  const db = adminClient();
  const variants = await shopify.fetchAllVariants();
  let created = 0, linked = 0, skipped = 0;
  for (const v of variants) {
    const sku = (v.sku ?? "").trim();
    if (!sku) { skipped++; continue; }
    const listing = { channel_id: "shopify", external_sku: sku, external_id: v.id, inventory_item_id: v.inventoryItem.id, price: Number(v.price), fulfilment: "merchant" };
    const { data: existingListing } = await db.from("ops_listings").select("id").eq("channel_id", "shopify").eq("external_sku", sku).maybeSingle();
    if (existingListing) {
      await db.from("ops_listings").update({ ...listing, updated_at: new Date().toISOString() }).eq("id", existingListing.id);
      linked++;
      continue;
    }
    let { data: product } = await db.from("ops_products").select("id").eq("sku", sku).maybeSingle();
    if (!product && v.barcode) ({ data: product } = await db.from("ops_products").select("id").eq("barcode", v.barcode).maybeSingle());
    if (!product) {
      const title = v.title && v.title !== "Default Title" ? `${v.product.title} – ${v.title}` : v.product.title;
      const { data: p, error } = await db.from("ops_products").insert({
        sku, title, barcode: v.barcode || null, brand: v.product.vendor ?? "", image_url: v.product.featuredMedia?.preview?.image?.url ?? null,
      }).select("id").single();
      if (error || !p) { skipped++; continue; }
      product = p;
      if ((v.inventoryQuantity ?? 0) > 0) {
        await db.from("ops_stock_movements").insert({ product_id: p.id, qty_change: v.inventoryQuantity, reason: "adjustment", note: "Opening stock from Shopify" });
      }
      created++;
    } else linked++;
    await db.from("ops_listings").insert({ ...listing, product_id: product.id });
  }
  return { created, linked, skipped, total: variants.length };
}
