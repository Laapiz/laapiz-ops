"use client";

import { useActionState, useState, useTransition } from "react";
import { readSlips, takeOffStock, type ReviewOrder, type TakeResult } from "./actions";

type Product = { id: string; sku: string; title: string };
type Channel = { id: string; name: string };

export function SlipReader({ products, channels }: { products: Product[]; channels: Channel[] }) {
  const [read, readAction, reading] = useActionState(readSlips, null);
  const [edits, setEdits] = useState<{ from: unknown; orders: ReviewOrder[] } | null>(null);
  const [result, setResult] = useState<TakeResult | null>(null);
  const [saving, startSaving] = useTransition();

  // A new read replaces the review table.
  const orders = edits && edits.from === read ? edits.orders : read?.orders ?? [];
  const update = (fn: (o: ReviewOrder[]) => ReviewOrder[]) => { setEdits({ from: read, orders: fn(structuredClone(orders)) }); setResult(null); };
  const todo = orders.filter((o) => o.status !== "done");
  const unmatched = todo.flatMap((o) => o.lines).filter((l) => !l.product_id).length;

  return (
    <div className="space-y-4">
      <form action={readAction} className="card space-y-3" onSubmit={() => setResult(null)}>
        <input name="files" type="file" multiple accept="application/pdf,.csv,text/csv" required className="input" />
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" disabled={reading}>{reading ? "Reading…" : "Read slips"}</button>
          <span className="text-xs text-slate-500">PDF labels and packing slips, many at once, or a CSV with order number, SKU and qty columns.</span>
        </div>
        {read?.error && <p className="text-sm text-red-600">{read.error}</p>}
        {read?.notes?.map((n) => <p key={n} className="text-sm text-amber-700">{n}</p>)}
      </form>

      {orders.length > 0 && (
        <div className="card space-y-4 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-medium">Check {orders.length} order{orders.length === 1 ? "" : "s"}</h2>
            <div className="flex items-center gap-3">
              {unmatched > 0 && <span className="text-sm text-amber-700">{unmatched} SKU{unmatched === 1 ? "" : "s"} without a product won&apos;t come off stock</span>}
              <button className="btn" disabled={saving || !todo.length}
                onClick={() => startSaving(async () => setResult(await takeOffStock(todo)))}>
                {saving ? "Saving…" : `Take off stock (${todo.length})`}
              </button>
            </div>
          </div>
          {result?.ok && <p className="text-sm text-green-700">{result.ok}</p>}
          {result?.error && <p className="text-sm text-red-600">{result.error}</p>}
          {result?.details?.map((d) => <p key={d} className="text-sm text-amber-700">{d}</p>)}

          <table className="table">
            <thead><tr><th>Order</th><th>Channel</th><th>Tracking</th><th>SKU</th><th>Qty</th><th>Product in stock list</th></tr></thead>
            <tbody>
              {orders.map((o, oi) => o.lines.length ? o.lines.map((l, li) => (
                <tr key={`${o.order_no}-${li}`} className={o.status === "done" ? "opacity-50" : ""}>
                  {li === 0 && (
                    <>
                      <td rowSpan={o.lines.length} className="font-mono text-xs">
                        {o.order_no}
                        {o.status === "done" && <div className="mt-1 font-sans text-green-700">Already done</div>}
                        <div className="mt-1 font-sans text-slate-400">{o.file}</div>
                      </td>
                      <td rowSpan={o.lines.length}>
                        <select className="input" value={o.channel ?? ""} disabled={o.status === "done"}
                          onChange={(e) => update((all) => { all[oi].channel = e.target.value || null; return all; })}>
                          <option value="">Choose…</option>
                          {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </td>
                      <td rowSpan={o.lines.length}>
                        <input className="input font-mono text-xs" value={o.tracking} disabled={o.status === "done"}
                          onChange={(e) => update((all) => { all[oi].tracking = e.target.value; return all; })} />
                      </td>
                    </>
                  )}
                  <td>
                    <input className="input font-mono text-xs" value={l.sku} disabled={o.status === "done"}
                      onChange={(e) => update((all) => { all[oi].lines[li].sku = e.target.value; return all; })} />
                    {l.title && <div className="mt-1 max-w-xs text-xs text-slate-500">{l.title}</div>}
                  </td>
                  <td className="w-24">
                    <input className="input" type="number" min={0} value={l.qty} disabled={o.status === "done"}
                      onChange={(e) => update((all) => { all[oi].lines[li].qty = Number(e.target.value); return all; })} />
                    {l.units > 1 && <div className="mt-1 text-xs text-slate-500">= {l.qty * l.units} units</div>}
                  </td>
                  <td>
                    <select className={`input ${l.product_id ? "" : "border-amber-400"}`} value={l.product_id ?? ""} disabled={o.status === "done"}
                      onChange={(e) => update((all) => { all[oi].lines[li].product_id = e.target.value || null; return all; })}>
                      <option value="">No product (don&apos;t take stock)</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.title.slice(0, 50)}</option>)}
                    </select>
                  </td>
                </tr>
              )) : (
                <tr key={o.order_no}>
                  <td className="font-mono text-xs">{o.order_no}</td>
                  <td colSpan={5} className="text-sm text-amber-700">
                    No SKU found on this slip.{" "}
                    <button className="underline" onClick={() => update((all) => { all[oi].lines.push({ sku: "", qty: 1, title: "", product_id: null, units: 1 }); return all; })}>Add a line</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
