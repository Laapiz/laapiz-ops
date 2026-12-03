import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { gbp, dateTime, daysAgoIso, CHANNEL_COLOURS } from "@/lib/format";

export default async function Dashboard() {
  const supabase = await createClient();
  const since = daysAgoIso(30);

  const [products, openOrders, recentOrders, movements, channels] = await Promise.all([
    supabase.from("ops_products").select("id, sku, title, stock_on_hand, reorder_level, avg_cost").eq("archived", false),
    supabase.from("ops_orders").select("id", { count: "exact", head: true }).in("status", ["new", "processing"]).eq("fulfilment", "merchant"),
    supabase.from("ops_orders").select("channel_id, items_total, shipping_paid, ordered_at, status").gte("ordered_at", since),
    supabase.from("ops_stock_movements").select("id, qty_change, reason, note, created_at, ops_products(sku, title)").order("created_at", { ascending: false }).limit(8),
    supabase.from("ops_channels").select("id, name, enabled, status"),
  ]);

  const list = products.data ?? [];
  const stockValue = list.reduce((s, p) => s + Math.max(p.stock_on_hand, 0) * Number(p.avg_cost), 0);
  const low = list.filter((p) => p.stock_on_hand <= p.reorder_level).sort((a, b) => a.stock_on_hand - b.stock_on_hand);
  const orders30 = (recentOrders.data ?? []).filter((o) => o.status !== "cancelled");
  const sales30 = orders30.reduce((s, o) => s + Number(o.items_total) + Number(o.shipping_paid), 0);
  const byChannel = new Map<string, { n: number; total: number }>();
  for (const o of orders30) {
    const c = byChannel.get(o.channel_id) ?? { n: 0, total: 0 };
    c.n += 1;
    c.total += Number(o.items_total) + Number(o.shipping_paid);
    byChannel.set(o.channel_id, c);
  }

  const stats = [
    { label: "Orders to ship", value: String(openOrders.count ?? 0), href: "/orders" },
    { label: "Sales, last 30 days", value: gbp(sales30), href: "/orders" },
    { label: "Stock value at cost", value: gbp(stockValue), href: "/products" },
    { label: "Low or out of stock", value: String(low.length), href: "/products?filter=low" },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Dashboard</h1>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <Link key={s.label} href={s.href} className="card hover:border-indigo-300">
            <div className="text-xs uppercase tracking-wide text-slate-500">{s.label}</div>
            <div className="mt-1 text-2xl font-semibold">{s.value}</div>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 font-semibold">Sales by channel, last 30 days</h2>
          <table className="table">
            <thead><tr><th>Channel</th><th>Status</th><th className="text-right">Orders</th><th className="text-right">Sales</th></tr></thead>
            <tbody>
              {(channels.data ?? []).map((c) => (
                <tr key={c.id}>
                  <td><span className={`rounded px-2 py-0.5 text-xs ${CHANNEL_COLOURS[c.id]}`}>{c.name}</span></td>
                  <td className="text-slate-500">{c.status === "connected" ? "Connected" : c.status === "error" ? "Error" : "Not connected"}</td>
                  <td className="text-right">{byChannel.get(c.id)?.n ?? 0}</td>
                  <td className="text-right">{gbp(byChannel.get(c.id)?.total ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card">
          <h2 className="mb-3 font-semibold">Low stock</h2>
          {low.length === 0 ? <p className="text-sm text-slate-500">Nothing below its reorder level.</p> : (
            <table className="table">
              <thead><tr><th>SKU</th><th>Product</th><th className="text-right">In stock</th><th className="text-right">Reorder at</th></tr></thead>
              <tbody>
                {low.slice(0, 8).map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs">{p.sku}</td>
                    <td>{p.title}</td>
                    <td className={`text-right ${p.stock_on_hand <= 0 ? "font-semibold text-red-600" : ""}`}>{p.stock_on_hand}</td>
                    <td className="text-right">{p.reorder_level}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card lg:col-span-2">
          <h2 className="mb-3 font-semibold">Recent stock movements</h2>
          {(movements.data ?? []).length === 0 ? <p className="text-sm text-slate-500">No stock changes yet. Upload a supplier invoice to add stock.</p> : (
            <table className="table">
              <thead><tr><th>When</th><th>SKU</th><th>Reason</th><th className="text-right">Change</th><th>Note</th></tr></thead>
              <tbody>
                {(movements.data ?? []).map((m) => {
                  const p = m.ops_products as unknown as { sku: string; title: string } | null;
                  return (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap">{dateTime(m.created_at)}</td>
                      <td className="font-mono text-xs">{p?.sku}</td>
                      <td className="capitalize">{m.reason}</td>
                      <td className={`text-right ${m.qty_change > 0 ? "text-green-700" : "text-red-600"}`}>{m.qty_change > 0 ? `+${m.qty_change}` : m.qty_change}</td>
                      <td className="text-slate-500">{m.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
}
