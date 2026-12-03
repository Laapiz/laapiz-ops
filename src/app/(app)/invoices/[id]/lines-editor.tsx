"use client";

import { useState, useTransition } from "react";
import { gbp } from "@/lib/format";
import { saveLines, postInvoice, type LineInput } from "../actions";

type Inv = { id: string; status: string; supplier_name: string; invoice_number: string; shipping: number; total: number | null; subtotal: number | null };

const blank = (): LineInput => ({ description: "", supplier_code: "", barcode: "", qty: 1, unit_cost: 0, pack: 1, product_id: null, create_product: true, skip: false });

export function LinesEditor({ invoice, initialLines, products }: {
  invoice: Inv; initialLines: LineInput[]; products: { id: string; sku: string; title: string }[];
}) {
  const [header, setHeader] = useState({ supplier_name: invoice.supplier_name, invoice_number: invoice.invoice_number, shipping: invoice.shipping });
  const [lines, setLines] = useState<LineInput[]>(initialLines.length ? initialLines : [blank()]);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, start] = useTransition();
  const posted = invoice.status === "posted";

  const set = (i: number, patch: Partial<LineInput>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const goods = lines.filter((l) => !l.skip).reduce((s, l) => s + l.qty * l.unit_cost, 0);
  const units = lines.filter((l) => !l.skip).reduce((s, l) => s + l.qty, 0);

  const save = () => start(async () => setMsg(await saveLines(invoice.id, header, lines)));
  const post = () => start(async () => {
    const saved = await saveLines(invoice.id, header, lines);
    if (saved.error) return setMsg(saved);
    setMsg(await postInvoice(invoice.id));
  });

  return (
    <div className="space-y-4">
      <div className="card grid gap-3 sm:grid-cols-3">
        <label className="text-sm">Supplier<input disabled={posted} className="input mt-1" value={header.supplier_name} onChange={(e) => setHeader({ ...header, supplier_name: e.target.value })} /></label>
        <label className="text-sm">Invoice no.<input disabled={posted} className="input mt-1" value={header.invoice_number} onChange={(e) => setHeader({ ...header, invoice_number: e.target.value })} /></label>
        <label className="text-sm">Delivery charge £ (spread over the lines)<input disabled={posted} type="number" step="0.01" className="input mt-1" value={header.shipping} onChange={(e) => setHeader({ ...header, shipping: Number(e.target.value) })} /></label>
      </div>

      <div className="card overflow-x-auto">
        <table className="table min-w-[1100px]">
          <thead><tr><th>Description</th><th>Code</th><th>Barcode</th><th className="w-20">Cases</th><th className="w-20">Per case</th><th className="w-28">Case price £</th><th className="w-20 text-right">Units</th><th className="w-24 text-right">Unit cost</th><th className="w-64">Product</th><th>Skip</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className={l.skip ? "opacity-40" : ""}>
                <td><input disabled={posted} className="input" value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                <td><input disabled={posted} className="input font-mono text-xs" value={l.supplier_code} onChange={(e) => set(i, { supplier_code: e.target.value })} /></td>
                <td><input disabled={posted} className="input font-mono text-xs" value={l.barcode} onChange={(e) => set(i, { barcode: e.target.value })} /></td>
                <td><input disabled={posted} type="number" className="input" value={+(l.qty / l.pack).toFixed(3)} onChange={(e) => set(i, { qty: Math.round(Number(e.target.value) * l.pack) })} /></td>
                <td><input disabled={posted} type="number" min={1} className="input" value={l.pack}
                  onChange={(e) => { const p = Math.max(1, Math.round(Number(e.target.value) || 1)); set(i, { pack: p, qty: Math.round((l.qty / l.pack) * p), unit_cost: (l.unit_cost * l.pack) / p }); }} /></td>
                <td><input disabled={posted} type="number" step="0.01" className="input" value={+(l.unit_cost * l.pack).toFixed(4)} onChange={(e) => set(i, { unit_cost: Number(e.target.value) / l.pack })} /></td>
                <td className="text-right">{l.qty}</td>
                <td className="text-right">{gbp(l.unit_cost)}</td>
                <td>
                  <select disabled={posted} className="input" value={l.product_id ?? (l.create_product ? "__new" : "")}
                    onChange={(e) => set(i, e.target.value === "__new" ? { product_id: null, create_product: true } : { product_id: e.target.value || null, create_product: false })}>
                    <option value="">Choose…</option>
                    <option value="__new">+ New product ({l.supplier_code || l.barcode || "auto SKU"})</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.title}</option>)}
                  </select>
                </td>
                <td className="text-center"><input disabled={posted} type="checkbox" checked={l.skip} onChange={(e) => set(i, { skip: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!posted && <button className="mt-3 text-sm text-indigo-700" onClick={() => setLines([...lines, blank()])}>+ Add line</button>}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <span className="text-sm text-slate-600">
          {units} units · goods {gbp(goods)} · delivery {gbp(header.shipping)}
          {invoice.subtotal !== null && Math.abs(invoice.subtotal - goods) > 0.05 && (
            <b className="ml-2 text-amber-700">Invoice subtotal is {gbp(invoice.subtotal)}. Check the lines.</b>
          )}
        </span>
        {!posted && (
          <>
            <button className="btn-secondary" disabled={pending} onClick={save}>Save</button>
            <button className="btn" disabled={pending} onClick={post}>Add to stock</button>
          </>
        )}
        {posted && <span className="rounded bg-green-50 px-2 py-1 text-sm text-green-800">Added to stock</span>}
        {msg?.error && <span className="text-sm text-red-600">{msg.error}</span>}
        {msg?.ok && <span className="text-sm text-green-700">{msg.ok}</span>}
      </div>
    </div>
  );
}
