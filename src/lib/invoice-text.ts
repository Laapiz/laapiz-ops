// Free invoice reading: pulls the text out of a digital PDF (no AI) and finds
// the product lines by their numbers. Works for typical UK wholesaler invoices
// where each row ends with quantity, unit price and line value.
import { extractTextItems } from "unpdf";

export type ParsedLine = {
  description: string;
  supplier_code: string;
  barcode: string;
  qty: number; // single units
  unit_cost: number; // per single unit, net
  cases?: number;
  pack?: number;
};
export type ParsedInvoice = {
  supplier_name: string;
  invoice_number: string;
  invoice_date: string;
  subtotal: number | null;
  vat: number | null;
  total: number | null;
  lines: ParsedLine[];
  pack_column: boolean;
};

export type Cell = { x: number; text: string };

export async function pdfRows(bytes: Uint8Array): Promise<Cell[][]> {
  return (await pdfPages(bytes)).flat();
}

// Text rows per page, top to bottom, each row's cells left to right.
export async function pdfPages(bytes: Uint8Array): Promise<Cell[][][]> {
  const { items } = await extractTextItems(bytes);
  const pages: Cell[][][] = [];
  for (const page of items) {
    const rows: Cell[][] = [];
    const byY: { y: number; cells: Cell[] }[] = [];
    for (const it of page) {
      const text = it.str.trim();
      if (!text) continue;
      let row = byY.find((r) => Math.abs(r.y - it.y) < 2.5);
      if (!row) byY.push((row = { y: it.y, cells: [] }));
      row.cells.push({ x: it.x, text });
    }
    byY.sort((a, b) => b.y - a.y);
    for (const r of byY) rows.push(r.cells.sort((a, b) => a.x - b.x));
    pages.push(rows);
  }
  return pages;
}

const MONEY = /^£?-?\d{1,3}(,\d{3})*(\.\d{2,4})$|^£?-?\d+\.\d{2,4}$/;
const INT = /^\d{1,5}$/;
const num = (s: string) => Number(s.replace(/[£,]/g, ""));
const isBarcode = (s: string) => /^\d{8}$|^\d{12,14}$/.test(s);

function findHeaderPackColumn(rows: Cell[][]) {
  // Column headings are often split over two rows ("Unit" / "Sale"), so look at pairs of rows.
  const text = rows.map((r) => r.map((c) => c.text).join(" ").toLowerCase());
  const headerish = text.flatMap((t, i) => [t, `${t} ${text[i + 1] ?? ""}`, ...(rows[i] ?? []).map((c, j) => `${c.text} ${rows[i + 1]?.[j]?.text ?? ""}`.toLowerCase())]);
  const pairs = rows.flatMap((r, i) => r.flatMap((c) =>
    [1, 2].map((k) => {
      const below = rows[i + k]?.find((d) => Math.abs(d.x - c.x) < 15);
      return below ? `${c.text} ${below.text}`.toLowerCase() : "";
    })));
  return [...headerish, ...pairs].some((t) => /\bunit sale\b|\bcase size\b|\bpack size\b|\bunits? per case\b|\bper case\b|\bouter\b|\bpack qty\b/.test(t));
}

export function parseRows(rows: Cell[][], fileName = ""): ParsedInvoice {
  const packColumn = findHeaderPackColumn(rows);
  const lines: ParsedLine[] = [];
  let last: ParsedLine | null = null;
  let lastWasItem = false;

  for (const r of rows) {
    // Split cells into tokens but keep the description text together.
    const tokens = r.flatMap((c) => c.text.split(/\s+/)).filter(Boolean);
    const moneyIdx = tokens.map((t, i) => (MONEY.test(t) ? i : -1)).filter((i) => i >= 0);

    // A product row has at least a unit price and a line value where qty × price ≈ value.
    let found: { qtyIdx: number; priceIdx: number; valueIdx: number } | null = null;
    for (let a = moneyIdx.length - 2; a >= 0 && !found; a--) {
      const pi = moneyIdx[a], vi = moneyIdx[a + 1];
      const price = num(tokens[pi]), value = num(tokens[vi]);
      for (let q = pi - 1; q >= 0 && q >= pi - 4; q--) {
        if (!INT.test(tokens[q])) continue;
        const qty = Number(tokens[q]);
        if (qty > 0 && Math.abs(qty * price - value) <= Math.max(0.02, value * 0.002)) { found = { qtyIdx: q, priceIdx: pi, valueIdx: vi }; break; }
      }
    }

    if (!found) {
      // Wrapped description text belongs to the item above.
      const joined = tokens.join(" ").trim();
      if (lastWasItem && last && joined && !/[:£]/.test(joined) && !/^\d+$/.test(joined) && joined.length < 60 && !/total|vat|page|invoice/i.test(joined)) {
        last.description += " " + joined;
      } else lastWasItem = false;
      continue;
    }

    const before = tokens.slice(0, found.qtyIdx);
    let code = "", barcode = "";
    if (before.length && /^[A-Z0-9-]{3,20}$/i.test(before[0]) && /\d/.test(before[0])) {
      if (isBarcode(before[0])) barcode = before.shift()!;
      else code = before.shift()!;
    }
    const bcIdx = before.findIndex(isBarcode);
    if (bcIdx >= 0) barcode = before.splice(bcIdx, 1)[0];

    // Trailing plain integers before the qty are order qty / pack size columns.
    const ints: number[] = [];
    while (before.length && INT.test(before[before.length - 1])) ints.unshift(Number(before.pop()));
    const description = before.filter((t) => !/^[A-Z]$/.test(t)).join(" ").replace(/\s+/g, " ").trim();
    if (!description || /\b(total|vat|address|bank|conditions|carriage|delivery charge|discount)\b/i.test(description)) { lastWasItem = false; continue; }

    const cases = Number(tokens[found.qtyIdx]);
    const price = num(tokens[found.priceIdx]);
    // With a pack column the layout is usually: pack, ordered qty, shipped qty.
    const pack = packColumn && ints.length >= 2 ? ints[ints.length - 2] : packColumn && ints.length === 1 ? ints[0] : 1;
    const p = pack > 0 && pack <= 500 ? pack : 1;
    last = {
      description, supplier_code: code, barcode,
      qty: cases * p, unit_cost: Math.round((price / p) * 10000) / 10000,
      cases, pack: p,
    };
    lines.push(last);
    lastWasItem = true;
  }

  const all = rows.map((r) => r.map((c) => c.text).join("  "));
  const grab = (re: RegExp) => { for (const t of all) { const m = t.match(re); if (m) return m[1]; } return ""; };
  const money = (re: RegExp) => { const v = grab(re); return v ? num(v) : null; };

  const rawDate = grab(/\bdate\b[^0-9]{0,15}(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/i);
  let date = "";
  if (rawDate) {
    const [d, m, y] = rawDate.split(/[/.-]/).map(Number);
    const yy = y < 100 ? 2000 + y : y;
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) date = `${yy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const subtotal = money(/goods total\s+£?([\d,]+\.\d{2})/i) ?? money(/sub-?total\s+£?([\d,]+\.\d{2})/i) ?? money(/net total\s+£?([\d,]+\.\d{2})/i);
  const vat = money(/vat total\s+£?([\d,]+\.\d{2})/i) ?? money(/total vat\s+£?([\d,]+\.\d{2})/i);
  const total = money(/(?:invoice|grand|gross) total\s+£?([\d,]+\.\d{2})/i) ?? (subtotal !== null && vat !== null ? Math.round((subtotal + vat) * 100) / 100 : null);
  const domain = grab(/(?:www\.|@)([a-z0-9-]+)\.(?:co\.uk|com|uk|net)/i);
  const fromFile = fileName.replace(/\.[a-z]+$/i, "").replace(/invoice/i, "").replace(/[_-]+/g, " ").trim();

  return {
    supplier_name: fromFile || domain,
    invoice_number: grab(/\binvoice\s*(?:no|number|#)\.?:?\s*([A-Z0-9-]{3,})/i) || grab(/\border\s*no\.?:?\s+([A-Z0-9-]{3,})/i),
    invoice_date: date,
    subtotal, vat, total,
    lines,
    pack_column: packColumn,
  };
}

export async function readInvoicePdf(bytes: Uint8Array, fileName = "") {
  return parseRows(await pdfRows(bytes), fileName);
}
