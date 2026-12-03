// Reads packing slips and shipping labels (PDF or CSV) into orders with SKU lines.
// Works page by page: a packing slip page gives the order number and its SKU/qty
// table; a label page gives the tracking number and "1 x SKU" lines.
import { pdfPages, type Cell } from "./invoice-text";

export type Channel = "amazon" | "ebay" | "tiktok" | "temu" | "shopify";
export type SlipLine = { sku: string; qty: number; title: string };
export type SlipOrder = { order_no: string; channel: Channel | null; tracking: string; lines: SlipLine[]; pages: number[] };

const ORDER_PATTERNS: { channel: Channel; re: RegExp }[] = [
  { channel: "amazon", re: /\b(\d{3}-\d{7}-\d{7})\b/ },
  { channel: "ebay", re: /\b(\d{2}-\d{5}-\d{5})\b/ },
  { channel: "temu", re: /\b(PO-\d{3}-\d{10,24})\b/i },
  { channel: "tiktok", re: /\b(57\d{16})\b/ },
];
const TRACKING = /\b([A-Z]{2}\d{9}GB|1Z[0-9A-Z]{16}|\d{14,16}(?=\s|$)|H[0-9A-Z]{15})\b/;
const SKU_LIKE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{1,39}$/;

function rowText(r: Cell[]) { return r.map((c) => c.text).join(" ").replace(/\s+/g, " ").trim(); }

export function detectOrder(text: string): { order_no: string; channel: Channel | null } | null {
  const labelled = text.match(/order\s*(?:#|no\.?|number|id)\s*:?\s*([A-Z0-9-]{4,30})/i);
  for (const p of ORDER_PATTERNS) {
    const m = text.match(p.re);
    if (m) return { order_no: m[1], channel: p.channel };
  }
  if (labelled) return { order_no: labelled[1].replace(/^#/, ""), channel: /^\d{4,6}$/.test(labelled[1]) ? "shopify" : null };
  return null;
}

function parsePage(rows: Cell[][]) {
  const text = rows.map(rowText).join("\n");
  const order = detectOrder(text);
  const tracking = text.match(TRACKING)?.[1] ?? "";
  const lines: SlipLine[] = [];

  // Packing slip table: a header row with SKU and Qty, then "SKU  qty  description" rows.
  const head = rows.findIndex((r) => /\bsku\b/i.test(rowText(r)) && /\bqty|quantity\b/i.test(rowText(r)));
  if (head >= 0) {
    const cols = rows[head];
    const skuX = cols.find((c) => /sku/i.test(c.text))?.x ?? 0;
    for (const r of rows.slice(head + 1)) {
      const t = rowText(r);
      if (/total|subtotal|thank|page \d|return/i.test(t)) break;
      const words = t.split(" ");
      // SKU first, quantity next (the usual layout), description after.
      if (words.length >= 2 && SKU_LIKE.test(words[0]) && /\d/.test(words[0]) && /^\d{1,4}$/.test(words[1]) && Math.abs(r[0].x - skuX) < 40) {
        lines.push({ sku: words[0], qty: Number(words[1]), title: words.slice(2).join(" ") });
      } else if (lines.length && t && !/^\d/.test(t) && r[0].x > skuX + 20) {
        lines[lines.length - 1].title += " " + t; // wrapped description
      }
    }
  }

  // Label shorthand: "1 x BW-811707".
  const shorthand: SlipLine[] = [];
  for (const m of text.matchAll(/(?:^|\s)(\d{1,4})\s*[x×]\s*([A-Za-z0-9][A-Za-z0-9._\/-]{1,39})(?=\s|$)/g)) {
    if (/\d/.test(m[2])) shorthand.push({ sku: m[2], qty: Number(m[1]), title: "" });
  }
  return { order, tracking, lines, shorthand };
}

// "BW-811707 - Lucozade ... Pack of 12 - Qty 1 - 03-12-2026.pdf"
export function fromFileName(name: string): SlipLine | null {
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  const m = base.match(/^([A-Za-z0-9][A-Za-z0-9._\/-]{1,39})\s+-\s+(.+?)\s+-\s+qty\s*(\d+)/i);
  return m ? { sku: m[1], title: m[2], qty: Number(m[3]) } : null;
}

export async function readSlipsPdf(bytes: Uint8Array, fileName = ""): Promise<SlipOrder[]> {
  const pages = await pdfPages(bytes);
  const byOrder = new Map<string, SlipOrder>();
  const orphans: { tracking: string; shorthand: SlipLine[]; page: number }[] = [];

  pages.forEach((rows, i) => {
    const p = parsePage(rows);
    if (!p.order) { if (p.tracking || p.shorthand.length) orphans.push({ tracking: p.tracking, shorthand: p.shorthand, page: i + 1 }); return; }
    const o = byOrder.get(p.order.order_no) ?? { order_no: p.order.order_no, channel: p.order.channel, tracking: "", lines: [], pages: [] };
    o.pages.push(i + 1);
    if (p.tracking && !o.tracking) o.tracking = p.tracking;
    // The packing slip table wins; the label shorthand is used only when there's no slip.
    if (p.lines.length) o.lines = p.lines;
    else if (!o.lines.length && p.shorthand.length) o.lines = p.shorthand;
    byOrder.set(o.order_no, o);
  });

  // A label page without an order number goes with the order on the next page.
  const orders = [...byOrder.values()];
  for (const orph of orphans) {
    const next = orders.find((o) => o.pages.includes(orph.page + 1)) ?? orders.find((o) => o.pages.includes(orph.page - 1));
    if (next) { if (!next.tracking) next.tracking = orph.tracking; if (!next.lines.length) next.lines = orph.shorthand; next.pages.push(orph.page); }
  }

  // Fill in titles from the file name when the slip has none.
  const fn = fromFileName(fileName);
  for (const o of orders) for (const l of o.lines) if (!l.title && fn && fn.sku === l.sku) l.title = fn.title;
  return orders;
}

// CSV: needs order number, SKU and quantity columns (tracking optional).
export function readSlipsCsv(text: string): SlipOrder[] {
  const rows = text.replace(/^﻿/, "").split(/\r?\n/).filter(Boolean).map((l) => l.split(/,|;|\t/).map((c) => c.replace(/^"|"$/g, "").trim()));
  const h = rows.findIndex((r) => r.some((c) => /sku/i.test(c)) && r.some((c) => /order/i.test(c)));
  if (h < 0) throw new Error("The CSV needs order number, SKU and quantity columns.");
  const find = (re: RegExp) => rows[h].findIndex((c) => re.test(c));
  const ci = { order: find(/order/i), sku: find(/sku/i), qty: find(/qty|quantity/i), track: find(/track/i), title: find(/title|desc|product/i) };
  const map = new Map<string, SlipOrder>();
  for (const r of rows.slice(h + 1)) {
    const order_no = r[ci.order]; const sku = r[ci.sku];
    if (!order_no || !sku) continue;
    const det = detectOrder(order_no);
    const o = map.get(order_no) ?? { order_no, channel: det?.channel ?? null, tracking: ci.track >= 0 ? r[ci.track] ?? "" : "", lines: [], pages: [] };
    o.lines.push({ sku, qty: ci.qty >= 0 ? Number(r[ci.qty]) || 1 : 1, title: ci.title >= 0 ? r[ci.title] ?? "" : "" });
    map.set(order_no, o);
  }
  return [...map.values()];
}
