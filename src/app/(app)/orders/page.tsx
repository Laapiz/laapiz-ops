import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { gbp, dateTime, CHANNEL_COLOURS } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { markShipped, addManualOrder } from "./actions";

const TABS = [
  { key: "toship", label: "To ship" },
  { key: "shipped", label: "Shipped" },
  { key: "fba", label: "Fulfilled by channel" },
  { key: "all", label: "All" },
];

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : "toship";
  const channel = typeof sp.channel === "string" ? sp.channel : "";
  const supabase = await createClient();

  let q = supabase
    .from("ops_orders")
    .select("*, ops_order_lines(id, external_sku, title, qty, unit_price, product_id)")
    .order("ordered_at", { ascending: tab !== "toship" ? false : true })
    .limit(200);
  if (tab === "toship") q = q.in("status", ["new", "processing"]).eq("fulfilment", "merchant");
  if (tab === "shipped") q = q.eq("status", "shipped");
  if (tab === "fba") q = q.eq("fulfilment", "channel");
  if (channel) q = q.eq("channel_id", channel);
  const [{ data: orders }, { data: channels }] = await Promise.all([q, supabase.from("ops_channels").select("id, name").order("name")]);

  const href = (t: string, c = channel) => `/orders?tab=${t}${c ? `&channel=${c}` : ""}`;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Orders</h1>
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.key} href={href(t.key)} className={t.key === tab ? "btn" : "btn-secondary"}>{t.label}</Link>
        ))}
        <span className="mx-2 border-l border-slate-200" />
        <Link href={href(tab, "")} className={!channel ? "btn" : "btn-secondary"}>All channels</Link>
        {(channels ?? []).map((c) => (
          <Link key={c.id} href={href(tab, c.id)} className={channel === c.id ? "btn" : "btn-secondary"}>{c.name}</Link>
        ))}
      </div>

      <div className="space-y-3">
        {(orders ?? []).length === 0 && <div className="card text-sm text-slate-500">No orders here. Orders appear once a channel is connected, or add one by hand below.</div>}
        {(orders ?? []).map((o) => {
          const unmatched = (o.ops_order_lines ?? []).filter((l: { product_id: string | null }) => !l.product_id).length;
          return (
            <div key={o.id} className="card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span className={`rounded px-2 py-0.5 text-xs ${CHANNEL_COLOURS[o.channel_id]}`}>{o.channel_id}</span>
                  <span className="font-mono text-sm">{o.external_order_id}</span>
                  <span className="text-sm text-slate-500">{dateTime(o.ordered_at)}</span>
                  {o.fulfilment === "channel" && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs">FBA / channel ships</span>}
                  {unmatched > 0 && <span className="rounded bg-red-50 px-2 py-0.5 text-xs text-red-700">{unmatched} line(s) not linked to a product</span>}
                </div>
                <div className="text-sm"><span className="capitalize">{o.status}</span> · <b>{gbp(Number(o.items_total) + Number(o.shipping_paid))}</b></div>
              </div>
              <div className="mt-2 text-sm">
                {o.buyer_name && <div className="text-slate-600">{o.buyer_name}</div>}
                <ul className="mt-1 list-disc pl-5">
                  {(o.ops_order_lines ?? []).map((l: { id: string; qty: number; external_sku: string; title: string; unit_price: number }) => (
                    <li key={l.id}>{l.qty} × <span className="font-mono text-xs">{l.external_sku}</span> {l.title !== l.external_sku && l.title} @ {gbp(l.unit_price)}</li>
                  ))}
                </ul>
              </div>
              {o.fulfilment === "merchant" && ["new", "processing"].includes(o.status) && (
                <ActionForm action={markShipped} submit="Mark shipped" className="mt-3 flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={o.id} />
                  <input name="carrier" placeholder="Carrier" className="input w-40" />
                  <input name="tracking_number" placeholder="Tracking number" className="input w-56" />
                </ActionForm>
              )}
              {o.status === "shipped" && <div className="mt-2 text-sm text-slate-500">Shipped {dateTime(o.shipped_at)} {o.carrier} {o.tracking_number}</div>}
            </div>
          );
        })}
      </div>

      <details className="card max-w-3xl">
        <summary className="cursor-pointer font-semibold">Add an order by hand</summary>
        <ActionForm action={addManualOrder} submit="Add order" className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <select name="channel_id" className="input">{(channels ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input name="external_order_id" placeholder="Order number" className="input" />
            <input name="buyer_name" placeholder="Buyer" className="input" />
            <input name="external_sku" required placeholder="Channel SKU *" className="input" />
            <input name="qty" type="number" min={1} defaultValue={1} className="input" />
            <input name="unit_price" type="number" step="0.01" placeholder="Price each £" className="input" />
            <select name="fulfilment" className="input"><option value="merchant">You ship (FBM)</option><option value="channel">Channel ships (FBA)</option></select>
          </div>
        </ActionForm>
      </details>
    </div>
  );
}
