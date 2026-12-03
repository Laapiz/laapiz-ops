// Free CSV import for supplier invoices or order confirmations.
import type { ParsedInvoice, ParsedLine } from "./invoice-text";

function splitCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t", "|"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

const num = (s: string | undefined) => {
  const v = Number(String(s ?? "").replace(/[£$€,\s]/g, ""));
  return Number.isFinite(v) ? v : NaN;
};

const FIND: Record<string, RegExp> = {
  description: /desc|product|item name|title|name/i,
  code: /code|sku|item no|item #|ref/i,
  barcode: /ean|upc|barcode|gtin/i,
  qty: /qty|quantity|ship|units|cases/i,
  pack: /pack|case size|unit sale|per case|outer/i,
  price: /price|cost|rate/i,
  value: /value|line total|amount|net/i,
};

export function readInvoiceCsv(text: string, fileName = ""): ParsedInvoice {
  const rows = splitCsv(text.replace(/^﻿/, ""));
  // The header is the first row that names a description and a quantity or price.
  const h = rows.findIndex((r) => r.some((c) => FIND.description.test(c)) && r.some((c) => FIND.qty.test(c) || FIND.price.test(c)));
  if (h < 0) throw new Error("Couldn't find the column headings (description, quantity, price) in this file.");
  const head = rows[h];
  const col = (k: string, not: RegExp[] = []) => head.findIndex((c) => FIND[k].test(c) && !not.some((n) => n.test(c)));
  const c = {
    description: col("description", [/code/i]),
    barcode: col("barcode"),
    code: col("code", [FIND.barcode, /desc/i]),
    pack: col("pack"),
    qty: col("qty", [FIND.pack, /ord/i]) >= 0 ? col("qty", [FIND.pack, /ord/i]) : col("qty", [FIND.pack]),
    price: col("price", [/rrp|retail|value|total/i]),
    value: col("value", [/vat/i]),
  };
  const lines: ParsedLine[] = [];
  for (const r of rows.slice(h + 1)) {
    const description = r[c.description] ?? "";
    const qtyRaw = num(r[c.qty]);
    if (!description || !Number.isFinite(qtyRaw) || qtyRaw <= 0) continue;
    const pack = c.pack >= 0 && num(r[c.pack]) > 0 ? num(r[c.pack]) : 1;
    let price = num(r[c.price]);
    if (!Number.isFinite(price) && c.value >= 0) price = num(r[c.value]) / qtyRaw;
    lines.push({
      description,
      supplier_code: c.code >= 0 ? r[c.code] ?? "" : "",
      barcode: c.barcode >= 0 ? (r[c.barcode] ?? "").replace(/\D/g, "") : "",
      qty: Math.round(qtyRaw * pack),
      unit_cost: Number.isFinite(price) ? Math.round((price / pack) * 10000) / 10000 : 0,
      cases: qtyRaw,
      pack,
    });
  }
  if (!lines.length) throw new Error("No product lines with a quantity were found in this file.");
  return {
    supplier_name: fileName.replace(/\.[a-z]+$/i, "").replace(/invoice/i, "").replace(/[_-]+/g, " ").trim(),
    invoice_number: "", invoice_date: "", subtotal: null, vat: null, total: null,
    lines, pack_column: c.pack >= 0,
  };
}
