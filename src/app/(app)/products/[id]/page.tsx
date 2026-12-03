import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { gbp, dateTime, CHANNEL_COLOURS } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { adjustStock, saveListing, removeListing, updateProduct } from "../actions";

export default async function ProductPage({ params }: PageProps<"/products/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: p }, { data: listings }, { data: moves }, { data: channels }] = await Promise.all([
    supabase.from("ops_products").select("*").eq("id", id).maybeSingle(),
    supabase.from("ops_listings").select("*").eq("product_id", id).order("channel_id"),
    supabase.from("ops_stock_movements").select("*").eq("product_id", id).order("created_at", { ascending: false }).limit(50),
    supabase.from("ops_channels").select("id, name").order("name"),
  ]);
  if (!p) notFound();

  return (
    <div className="space-y-6">
      <div>
        <div className="font-mono text-sm text-slate-500">{p.sku}</div>
        <h1 className="text-2xl font-semibold">{p.title || p.sku}</h1>
        <div className="mt-2 flex gap-6 text-sm">
          <span>In stock: <b className={p.stock_on_hand <= p.reorder_level ? "text-red-600" : ""}>{p.stock_on_hand}</b></span>
          <span>Average cost: <b>{gbp(p.avg_cost)}</b></span>
          <span>Stock value: <b>{gbp(Math.max(p.stock_on_hand, 0) * Number(p.avg_cost))}</b></span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 font-semibold">Details</h2>
          <ActionForm action={updateProduct} className="space-y-3">
            <input type="hidden" name="id" value={p.id} />
            <input name="title" defaultValue={p.title} placeholder="Title" className="input" />
            <div className="grid grid-cols-2 gap-3">
              <input name="barcode" defaultValue={p.barcode ?? ""} placeholder="Barcode" className="input" />
              <input name="brand" defaultValue={p.brand} placeholder="Brand" className="input" />
              <label className="col-span-2 text-sm">Reorder when stock falls to
                <input name="reorder_level" type="number" defaultValue={p.reorder_level} className="input mt-1" />
              </label>
            </div>
          </ActionForm>
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">Adjust stock</h2>
          <ActionForm action={adjustStock} submit="Apply" className="space-y-3">
            <input type="hidden" name="product_id" value={p.id} />
            <div className="grid grid-cols-2 gap-3">
              <input name="qty" type="number" required placeholder="+5 or -2" className="input" />
              <select name="reason" className="input" defaultValue="adjustment">
                <option value="adjustment">Stock count / correction</option>
                <option value="return">Customer return</option>
              </select>
            </div>
            <input name="note" placeholder="Note (optional)" className="input" />
          </ActionForm>
        </section>
      </div>

      <section className="card">
        <h2 className="mb-1 font-semibold">Where it&apos;s listed</h2>
        <p className="mb-3 text-sm text-slate-500">Link this product to its listing on each channel. Orders for that channel SKU will then take stock from here. FBA listings are tracked but don&apos;t use your own stock.</p>
        <table className="table mb-4">
          <thead><tr><th>Channel</th><th>Channel SKU</th><th>Listing ID</th><th>Fulfilled by</th><th className="text-right">Units per sale</th><th className="text-right">Price</th><th /></tr></thead>
          <tbody>
            {(listings ?? []).length === 0 && <tr><td colSpan={7} className="text-slate-500">Not linked to any channel yet.</td></tr>}
            {(listings ?? []).map((l) => (
              <tr key={l.id}>
                <td><span className={`rounded px-2 py-0.5 text-xs ${CHANNEL_COLOURS[l.channel_id]}`}>{l.channel_id}</span></td>
                <td className="font-mono text-xs">{l.external_sku}</td>
                <td className="font-mono text-xs">{l.external_id}</td>
                <td>{l.fulfilment === "channel" ? (l.channel_id === "amazon" ? "Amazon (FBA)" : "Channel") : l.channel_id === "amazon" ? "You (FBM)" : "You"}</td>
                <td className="text-right">{l.units_per_listing}</td>
                <td className="text-right">{gbp(l.price)}</td>
                <td className="text-right">
                  <form action={removeListing}>
                    <input type="hidden" name="id" value={l.id} />
                    <input type="hidden" name="product_id" value={p.id} />
                    <button className="text-xs text-red-600 hover:underline">Remove</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <ActionForm action={saveListing} submit="Add listing" className="space-y-3">
          <input type="hidden" name="product_id" value={p.id} />
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <select name="channel_id" className="input" required>
              {(channels ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input name="external_sku" required placeholder="Channel SKU *" defaultValue={p.sku} className="input" />
            <input name="external_id" placeholder="ASIN / item ID" className="input" />
            <select name="fulfilment" className="input" defaultValue="merchant">
              <option value="merchant">You ship (FBM)</option>
              <option value="channel">Channel ships (FBA)</option>
            </select>
            <input name="units_per_listing" type="number" min={1} defaultValue={1} title="Units per sale, e.g. 6 for a 6-pack" className="input" />
            <input name="price" type="number" step="0.01" placeholder="Price £" className="input" />
          </div>
        </ActionForm>
      </section>

      <section className="card">
        <h2 className="mb-3 font-semibold">Stock history</h2>
        <table className="table">
          <thead><tr><th>When</th><th>Reason</th><th className="text-right">Change</th><th className="text-right">Unit cost</th><th>Note</th></tr></thead>
          <tbody>
            {(moves ?? []).map((m) => (
              <tr key={m.id}>
                <td>{dateTime(m.created_at)}</td>
                <td className="capitalize">{m.reason}</td>
                <td className={`text-right ${m.qty_change > 0 ? "text-green-700" : "text-red-600"}`}>{m.qty_change > 0 ? `+${m.qty_change}` : m.qty_change}</td>
                <td className="text-right">{m.unit_cost === null ? "–" : gbp(m.unit_cost)}</td>
                <td className="text-slate-500">{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
