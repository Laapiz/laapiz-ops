"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import Anthropic from "@anthropic-ai/sdk";
import { extractInvoice } from "@/lib/invoice-extract";

const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export async function uploadInvoice(_: unknown, f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a PDF or photo of the invoice." };
  if (!ALLOWED.includes(file.type)) return { error: "Upload a PDF, JPG, PNG or WebP file." };

  const supabase = await createClient();
  const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  const up = await supabase.storage.from("ops-invoices").upload(path, bytes, { contentType: file.type });
  if (up.error) return { error: `Upload failed: ${up.error.message}` };

  const { data: inv, error } = await supabase
    .from("ops_invoices")
    .insert({ file_path: path, file_name: file.name, supplier_name: String(f.get("supplier_name") ?? "").trim() })
    .select("id")
    .single();
  if (error || !inv) return { error: error?.message ?? "Couldn't save the invoice." };

  await readInto(inv.id, bytes, file.type, String(f.get("supplier_name") ?? "").trim());
  redirect(`/invoices/${inv.id}`);
}

function friendlyError(e: unknown) {
  if (e instanceof Anthropic.APIError) {
    const msg = e.message.toLowerCase();
    if (msg.includes("credit balance")) return "Invoice reading is paused: the Anthropic account has no credit. Add credit at console.anthropic.com, then click Read again.";
    if (e instanceof Anthropic.AuthenticationError) return "Invoice reading isn't set up correctly: the Anthropic API key was rejected. Check ANTHROPIC_API_KEY in Vercel.";
    if (e instanceof Anthropic.RateLimitError) return "Too many invoices are being read at once. Wait a minute, then click Read again.";
    return "The invoice reader is unavailable right now. Click Read again in a few minutes, or enter the lines by hand.";
  }
  return e instanceof Error ? e.message : "Couldn't read the invoice. Enter the lines by hand.";
}

// Read an invoice file and replace its lines. Used on upload and by "Read again".
async function readInto(invoiceId: string, bytes: Buffer, mediaType: string, supplierOverride = "") {
  const supabase = await createClient();
  if (!process.env.ANTHROPIC_API_KEY) {
    await supabase.from("ops_invoices").update({ message: "Automatic reading isn't set up yet, so enter the lines by hand." }).eq("id", invoiceId);
    return;
  }
  try {
    const x = await extractInvoice(bytes, mediaType);

    // Match lines to existing products by barcode, then by SKU = supplier code.
    const barcodes = x.lines.map((l) => l.barcode).filter(Boolean);
    const codes = x.lines.map((l) => l.supplier_code).filter(Boolean);
    const [{ data: byBarcode }, { data: bySku }] = await Promise.all([
      barcodes.length ? supabase.from("ops_products").select("id, barcode").in("barcode", barcodes) : Promise.resolve({ data: [] }),
      codes.length ? supabase.from("ops_products").select("id, sku").in("sku", codes) : Promise.resolve({ data: [] }),
    ]);
    const bc = new Map((byBarcode ?? []).map((p) => [p.barcode, p.id]));
    const sk = new Map((bySku ?? []).map((p) => [p.sku, p.id]));

    await supabase.from("ops_invoices").update({
      supplier_name: supplierOverride || x.supplier_name,
      invoice_number: x.invoice_number,
      invoice_date: /^\d{4}-\d{2}-\d{2}$/.test(x.invoice_date) ? x.invoice_date : null,
      currency: x.currency || "GBP",
      subtotal: x.subtotal, vat: x.vat, total: x.total, shipping: x.shipping ?? 0,
      status: "extracted",
      message: "",
    }).eq("id", invoiceId);

    await supabase.from("ops_invoice_lines").delete().eq("invoice_id", invoiceId);
    if (x.lines.length) {
      await supabase.from("ops_invoice_lines").insert(
        x.lines.map((l, i) => {
          const product_id = (l.barcode && bc.get(l.barcode)) || (l.supplier_code && sk.get(l.supplier_code)) || null;
          return {
            invoice_id: invoiceId, position: i, description: l.description,
            supplier_code: l.supplier_code || null, barcode: l.barcode || null,
            qty: Math.round(l.qty), unit_cost: l.unit_cost,
            product_id, create_product: !product_id,
          };
        }),
      );
    }
  } catch (e) {
    await supabase.from("ops_invoices").update({ status: "failed", message: friendlyError(e) }).eq("id", invoiceId);
  }
}

export async function readAgain(invoiceId: string) {
  const supabase = await createClient();
  const { data: inv } = await supabase.from("ops_invoices").select("status, file_path, file_name, supplier_name").eq("id", invoiceId).single();
  if (!inv?.file_path) return { error: "There's no file on this invoice." };
  if (inv.status === "posted") return { error: "This invoice has already been added to stock." };
  const { data: blob, error } = await supabase.storage.from("ops-invoices").download(inv.file_path);
  if (error || !blob) return { error: "Couldn't open the stored file." };
  await readInto(invoiceId, Buffer.from(await blob.arrayBuffer()), blob.type || (inv.file_name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg"), inv.supplier_name);
  revalidatePath(`/invoices/${invoiceId}`);
  const { data: after } = await supabase.from("ops_invoices").select("status, message").eq("id", invoiceId).single();
  return after?.status === "failed" ? { error: after.message } : { ok: "Invoice read. Check the lines below." };
}

export type LineInput = {
  id?: string;
  description: string;
  supplier_code: string;
  barcode: string;
  qty: number;
  unit_cost: number;
  product_id: string | null;
  create_product: boolean;
  skip: boolean;
};

export async function saveLines(invoiceId: string, header: { supplier_name: string; invoice_number: string; shipping: number }, lines: LineInput[]) {
  const supabase = await createClient();
  const { data: inv } = await supabase.from("ops_invoices").select("status").eq("id", invoiceId).single();
  if (inv?.status === "posted") return { error: "This invoice has already been added to stock." };

  await supabase.from("ops_invoices").update({ ...header, status: inv?.status === "uploaded" || inv?.status === "failed" ? "extracted" : inv?.status }).eq("id", invoiceId);
  await supabase.from("ops_invoice_lines").delete().eq("invoice_id", invoiceId);
  if (lines.length) {
    const { error } = await supabase.from("ops_invoice_lines").insert(
      lines.map((l, i) => ({
        invoice_id: invoiceId, position: i, description: l.description,
        supplier_code: l.supplier_code || null, barcode: l.barcode || null,
        qty: Math.round(l.qty) || 0, unit_cost: l.unit_cost || 0,
        product_id: l.product_id || null, create_product: !l.product_id && l.create_product, skip: l.skip,
      })),
    );
    if (error) return { error: error.message };
  }
  revalidatePath(`/invoices/${invoiceId}`);
  return { ok: "Saved." };
}

export async function postInvoice(invoiceId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ops_post_invoice", { p_invoice: invoiceId });
  if (error) return { error: error.message };
  revalidatePath("/invoices");
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/products");
  return { ok: `Added ${data} units to stock.` };
}
