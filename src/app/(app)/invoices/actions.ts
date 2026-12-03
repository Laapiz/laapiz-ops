"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import Anthropic from "@anthropic-ai/sdk";
import { extractInvoice } from "@/lib/invoice-extract";
import { readInvoicePdf } from "@/lib/invoice-text";
import { readInvoiceCsv } from "@/lib/invoice-csv";


async function afterStockChange(productIds?: string[]) {
  try { const { pushStock } = await import("@/lib/channels/sync"); await pushStock(productIds); } catch { /* shown on the Channels page */ }
}

const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/csv", "application/vnd.ms-excel"];

export async function uploadInvoice(_: unknown, f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a PDF or photo of the invoice." };
  const isCsv = /\.csv$/i.test(file.name);
  if (!ALLOWED.includes(file.type) && !isCsv) return { error: "Upload a PDF, CSV, JPG, PNG or WebP file. Save Excel files as CSV first." };

  const supabase = await createClient();
  const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  const up = await supabase.storage.from("ops-invoices").upload(path, bytes, { contentType: isCsv ? "text/csv" : file.type });
  if (up.error) return { error: `Upload failed: ${up.error.message}` };

  const { data: inv, error } = await supabase
    .from("ops_invoices")
    .insert({ file_path: path, file_name: file.name, supplier_name: String(f.get("supplier_name") ?? "").trim() })
    .select("id")
    .single();
  if (error || !inv) return { error: error?.message ?? "Couldn't save the invoice." };

  await readInto(inv.id, bytes, file.type, file.name, String(f.get("supplier_name") ?? "").trim());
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

type Parsed = {
  supplier_name: string; invoice_number: string; invoice_date: string; currency?: string;
  subtotal: number | null; vat: number | null; total: number | null; shipping?: number | null;
  lines: { description: string; supplier_code: string; barcode: string; qty: number; unit_cost: number; pack?: number }[];
};

// Read an invoice file and replace its lines. Used on upload and by "Read again".
// Free first: CSV files and digital PDFs are read without AI. Photos and scanned
// PDFs use Claude when an API key with credit is set up.
async function readInto(invoiceId: string, bytes: Buffer, mediaType: string, fileName: string, supplierOverride = "") {
  const supabase = await createClient();
  let parsed: Parsed | null = null;
  let note = "";
  try {
    if (mediaType === "text/csv" || /\.csv$/i.test(fileName)) {
      parsed = readInvoiceCsv(bytes.toString("utf8"), fileName);
      note = "Read from the CSV file. Check the quantities and case sizes before adding to stock.";
    } else if (mediaType === "application/pdf") {
      const free = await readInvoicePdf(new Uint8Array(bytes), fileName);
      if (free.lines.length) {
        parsed = free;
        note = free.pack_column
          ? "Read from the PDF text. Quantities were converted from cases to single units using the invoice's case size; check them before adding to stock."
          : "Read from the PDF text. Check the lines before adding to stock.";
      }
    }
    if (!parsed) {
      if (!process.env.ANTHROPIC_API_KEY) {
        await supabase.from("ops_invoices").update({
          status: "failed",
          message: mediaType === "application/pdf"
            ? "This PDF has no readable text (it's probably a scan), so enter the lines by hand or upload the supplier's CSV."
            : "Photos need the optional AI reader, which isn't set up. Upload the supplier's PDF or CSV instead, or enter the lines by hand.",
        }).eq("id", invoiceId);
        return;
      }
      parsed = await extractInvoice(bytes, mediaType);
      note = "";
    }

    // Match lines to existing products by barcode, then by SKU = supplier code.
    const barcodes = parsed.lines.map((l) => l.barcode).filter(Boolean);
    const codes = parsed.lines.map((l) => l.supplier_code).filter(Boolean);
    const [{ data: byBarcode }, { data: bySku }] = await Promise.all([
      barcodes.length ? supabase.from("ops_products").select("id, barcode").in("barcode", barcodes) : Promise.resolve({ data: [] }),
      codes.length ? supabase.from("ops_products").select("id, sku").in("sku", codes) : Promise.resolve({ data: [] }),
    ]);
    const bc = new Map((byBarcode ?? []).map((p) => [p.barcode, p.id]));
    const sk = new Map((bySku ?? []).map((p) => [p.sku, p.id]));

    await supabase.from("ops_invoices").update({
      supplier_name: supplierOverride || parsed.supplier_name,
      invoice_number: parsed.invoice_number,
      invoice_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.invoice_date) ? parsed.invoice_date : null,
      currency: parsed.currency || "GBP",
      subtotal: parsed.subtotal, vat: parsed.vat, total: parsed.total, shipping: parsed.shipping ?? 0,
      status: "extracted",
      message: note,
    }).eq("id", invoiceId);

    await supabase.from("ops_invoice_lines").delete().eq("invoice_id", invoiceId);
    if (parsed.lines.length) {
      await supabase.from("ops_invoice_lines").insert(
        parsed.lines.map((l, i) => {
          const product_id = (l.barcode && bc.get(l.barcode)) || (l.supplier_code && sk.get(l.supplier_code)) || null;
          return {
            invoice_id: invoiceId, position: i, description: l.description,
            supplier_code: l.supplier_code || null, barcode: l.barcode || null,
            qty: Math.round(l.qty), unit_cost: l.unit_cost, pack: Math.max(1, Math.round(l.pack ?? 1)),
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
  const name = inv.file_name.toLowerCase();
  const type = name.endsWith(".pdf") ? "application/pdf" : name.endsWith(".csv") ? "text/csv" : blob.type || "image/jpeg";
  await readInto(invoiceId, Buffer.from(await blob.arrayBuffer()), type, inv.file_name, inv.supplier_name);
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
  pack: number;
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
        qty: Math.round(l.qty) || 0, unit_cost: l.unit_cost || 0, pack: Math.max(1, Math.round(l.pack || 1)),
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
  const { data: posted } = await supabase.from("ops_invoice_lines").select("product_id").eq("invoice_id", invoiceId);
  await afterStockChange((posted ?? []).map((l) => l.product_id).filter(Boolean) as string[]);
  revalidatePath("/invoices");
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/products");
  return { ok: `Added ${data} units to stock.` };
}
