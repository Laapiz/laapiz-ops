import { createClient } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { SlipReader } from "./slip-reader";

export default async function SlipsPage() {
  const supabase = await createClient();
  const [{ data: products }, { data: channels }, { data: recent }] = await Promise.all([
    supabase.from("ops_products").select("id, sku, title").eq("archived", false).order("sku"),
    supabase.from("ops_channels").select("id, name").order("name"),
    supabase.from("ops_orders").select("id, channel_id, external_order_id, tracking_number, shipped_at, ops_order_lines(external_sku, qty, product_id)")
      .eq("raw->>source", "packing_slip").order("shipped_at", { ascending: false }).limit(30),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Packing slips</h1>
        <p className="mt-1 text-sm text-slate-600">
          Upload the labels and packing slips you print. Each order is marked shipped and its SKUs come off stock once.
          Uploading the same slip again changes nothing.
        </p>
      </div>
      <SlipReader products={products ?? []} channels={channels ?? []} />
      <div className="card overflow-x-auto">
        <h2 className="mb-3 font-medium">Recently taken off stock</h2>
        {recent?.length ? (
          <table className="table">
            <thead><tr><th>Shipped</th><th>Channel</th><th>Order</th><th>SKUs</th><th>Tracking</th></tr></thead>
            <tbody>
              {recent.map((o) => (
                <tr key={o.id}>
                  <td className="whitespace-nowrap">{o.shipped_at ? dateTime(o.shipped_at) : ""}</td>
                  <td>{channels?.find((c) => c.id === o.channel_id)?.name ?? o.channel_id}</td>
                  <td className="font-mono text-xs">{o.external_order_id}</td>
                  <td>{o.ops_order_lines.map((l) => (
                    <div key={l.external_sku} className={l.product_id ? "" : "text-amber-700"}>{l.qty} × {l.external_sku}{l.product_id ? "" : " (no product)"}</div>
                  ))}</td>
                  <td className="font-mono text-xs">{o.tracking_number}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-slate-500">Nothing yet.</p>}
      </div>
    </div>
  );
}
