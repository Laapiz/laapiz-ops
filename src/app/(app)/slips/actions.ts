"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { readSlipsPdf, readSlipsCsv, type SlipOrder } from "@/lib/slips";

export type ReviewLine = { sku: string; qty: number; title: string; product_id: string | null; units: number };
export type ReviewOrder = {
  order_no: string; channel: string | null; tracking: string; pages: number[]; file: string;
  status: "new" | "done" | "partly";
  lines: ReviewLine[];
};
export type ReadResult = { orders?: ReviewOrder[]; error?: string; notes?: string[] };

const MAX_FILES = 50;

export async function readSlips(_: unknown, f: FormData): Promise<ReadResult> {
  const files = f.getAll("files").filter((x): x is File => x instanceof File && x.size > 0);
  if (!files.length) return { error: "Choose one or more packing slip PDFs (or a CSV)." };
  if (files.length > MAX_FILES) return { error: `Upload up to ${MAX_FILES} files at a time.` };

  const found: (SlipOrder & { file: string })[] = [];
  const notes: string[] = [];
  for (const file of files) {
    try {
      const isCsv = /\.csv$/i.test(file.name) || file.type === "text/csv";
      const orders = isCsv ? readSlipsCsv(await file.text()) : await readSlipsPdf(new Uint8Array(await file.arrayBuffer()), file.name);
      if (!orders.length) notes.push(`${file.name}: no order number found. Is it a scanned image? Only digital PDFs can be read.`);
      for (const o of orders) {
        if (!o.lines.length) notes.push(`${file.name}: order ${o.order_no} has no SKU lines. Add them below.`);
        found.push({ ...o, file: file.name });
      }
    } catch (e) {
      notes.push(`${file.name}: ${e instanceof Error ? e.message : "couldn't be read"}`);
    }
  }

  // The same order in two files (label + slip printed separately) becomes one.
  const merged = new Map<string, SlipOrder & { file: string }>();
  for (const o of found) {
    const m = merged.get(o.order_no);
    if (!m) { merged.set(o.order_no, { ...o, lines: [...o.lines] }); continue; }
    if (!m.tracking) m.tracking = o.tracking;
    if (!m.lines.length) m.lines = o.lines;
    if (!m.file.includes(o.file)) m.file += `, ${o.file}`;
  }
  const orders = [...merged.values()];
  if (!orders.length) return { error: notes.join(" ") || "No orders found in those files." };

  const supabase = await createClient();
  const skus = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.sku)))];
  const [{ data: products }, { data: listings }, { data: existing }] = await Promise.all([
    supabase.from("ops_products").select("id, sku").in("sku", skus.length ? skus : ["-"]),
    supabase.from("ops_listings").select("product_id, channel_id, external_sku, units_per_listing").in("external_sku", skus.length ? skus : ["-"]),
    supabase.from("ops_orders").select("external_order_id, channel_id, ops_order_lines(stock_deducted, product_id)").in("external_order_id", orders.map((o) => o.order_no)),
  ]);

  const review: ReviewOrder[] = orders.map((o) => {
    const prev = existing?.find((e) => e.external_order_id === o.order_no && (!o.channel || e.channel_id === o.channel));
    const prevLines = prev?.ops_order_lines ?? [];
    const status: ReviewOrder["status"] = !prev ? "new" : prevLines.length && prevLines.every((l) => l.stock_deducted) ? "done" : "partly";
    return {
      order_no: o.order_no, channel: o.channel ?? prev?.channel_id ?? null, tracking: o.tracking, pages: o.pages, file: o.file, status,
      lines: o.lines.map((l) => {
        const lst = listings?.find((x) => x.external_sku === l.sku && x.channel_id === o.channel) ?? listings?.find((x) => x.external_sku === l.sku);
        const prod = products?.find((p) => p.sku.toLowerCase() === l.sku.toLowerCase());
        return { ...l, product_id: lst?.product_id ?? prod?.id ?? null, units: lst?.units_per_listing ?? 1 };
      }),
    };
  });
  return { orders: review, notes };
}

function carrierFor(t: string) {
  if (/^[A-Z]{2}\d{9}GB$/.test(t)) return "Royal Mail";
  if (/^1Z/.test(t)) return "UPS";
  if (/^H[0-9A-Z]{15}$/.test(t)) return "Evri";
  if (/^\d{14}$/.test(t)) return "DPD";
  return null;
}

export type TakeResult = { ok?: string; error?: string; details?: string[] };

export async function takeOffStock(orders: ReviewOrder[]): Promise<TakeResult> {
  const supabase = await createClient();
  let done = 0, skipped = 0, units = 0;
  const details: string[] = [];

  for (const o of orders) {
    if (!o.channel) { details.push(`${o.order_no}: pick a channel.`); continue; }
    const lines = o.lines.filter((l) => l.sku.trim() && l.qty > 0);
    if (!lines.length) { details.push(`${o.order_no}: no SKU lines, skipped.`); continue; }

    // Remember which product each channel SKU is, so next time it matches by itself.
    for (const l of lines) {
      if (!l.product_id) continue;
      const { data: lst } = await supabase.from("ops_listings").select("id, product_id").eq("channel_id", o.channel).eq("external_sku", l.sku.trim()).maybeSingle();
      if (!lst) {
        const { error } = await supabase.from("ops_listings").insert({ channel_id: o.channel, external_sku: l.sku.trim(), product_id: l.product_id, fulfilment: "merchant" });
        if (error) { details.push(`${o.order_no}: couldn't link ${l.sku} (${error.message}).`); }
      } else if (lst.product_id !== l.product_id) {
        await supabase.from("ops_listings").update({ product_id: l.product_id }).eq("id", lst.id);
      }
    }

    // An order seen before: link any lines that were unmatched last time, so their stock comes off now.
    const { data: prev } = await supabase.from("ops_orders").select("id, ops_order_lines(id, external_sku, product_id, stock_deducted)")
      .eq("channel_id", o.channel).eq("external_order_id", o.order_no).maybeSingle();
    if (prev) {
      const open = prev.ops_order_lines.filter((l) => !l.stock_deducted);
      if (!open.length && prev.ops_order_lines.length) { skipped++; continue; }
      for (const ol of open.filter((x) => !x.product_id)) {
        const { data: lst } = await supabase.from("ops_listings").select("id, product_id").eq("channel_id", o.channel).eq("external_sku", ol.external_sku).maybeSingle();
        if (lst) await supabase.from("ops_order_lines").update({ listing_id: lst.id, product_id: lst.product_id }).eq("id", ol.id);
      }
    }

    const { data: orderId, error } = await supabase.rpc("ops_import_order", {
      p: {
        channel_id: o.channel, external_order_id: o.order_no, status: "shipped", fulfilment: "merchant",
        raw: { source: "packing_slip", file: o.file },
        lines: lines.map((l) => ({ external_sku: l.sku.trim(), title: l.title, qty: l.qty })),
      },
    });
    if (error) { details.push(`${o.order_no}: ${error.message}`); continue; }

    const now = new Date().toISOString();
    await supabase.from("ops_orders").update({
      status: "shipped", tracking_number: o.tracking || null, carrier: o.tracking ? carrierFor(o.tracking) : null,
      shipped_at: now, updated_at: now,
    }).eq("id", orderId as string);

    done++;
    units += lines.filter((l) => l.product_id).reduce((s, l) => s + l.qty * (l.units || 1), 0);
    const unmatched = lines.filter((l) => !l.product_id).map((l) => l.sku);
    if (unmatched.length) details.push(`${o.order_no}: no product for ${unmatched.join(", ")}, so no stock was taken for it. Pick the product and upload the slip again.`);
  }

  revalidatePath("/orders"); revalidatePath("/products"); revalidatePath("/");
  const parts = [`${done} order${done === 1 ? "" : "s"} shipped, ${units} unit${units === 1 ? "" : "s"} taken off stock.`];
  if (skipped) parts.push(`${skipped} already done before, ignored.`);
  return { ok: parts.join(" "), details };
}
