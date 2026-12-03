import { createClient } from "@/lib/supabase/server";
import { dateTime, CHANNEL_COLOURS } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { CHANNELS, missingEnv } from "@/lib/channels/registry";
import { saveChannel } from "./actions";
import { ShopifyActions } from "./shopify-actions";

export default async function ChannelsPage({ searchParams }: PageProps<"/channels">) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("ops_channels").select("*");
  const rows = new Map((data ?? []).map((c) => [c.id, c]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Channels</h1>
        <p className="text-sm text-slate-500">Each channel needs its own API access. Keys are kept as server settings on Vercel, never in the database.</p>
      </div>
      {sp.shopify === "connected" && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">Shopify is connected. Next: Import products, then turn Sync on.</p>}
      {typeof sp.shopify_error === "string" && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{sp.shopify_error}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {CHANNELS.map((info) => {
          const c = rows.get(info.id);
          const missing = missingEnv(info);
          return (
            <section key={info.id} className="card space-y-3">
              <div className="flex items-center justify-between">
                <span className={`rounded px-2 py-0.5 text-sm font-medium ${CHANNEL_COLOURS[info.id]}`}>{c?.name ?? info.id}</span>
                <span className={`text-sm ${missing.length ? "text-amber-700" : "text-green-700"}`}>
                  {missing.length ? "Keys not added yet" : c?.status === "error" ? "Error" : c?.status === "connected" ? "Connected" : "Keys added"}
                </span>
              </div>
              <p className="text-sm text-slate-600">{info.howTo}</p>
              {info.approval === "review" && missing.length > 0 && <p className="text-xs text-amber-700">Needs approval from the platform, so apply early.</p>}
              {missing.length > 0 && (
                <p className="text-xs text-slate-500">Missing settings: <span className="font-mono">{missing.join(", ")}</span></p>
              )}
              {c?.last_error && <p className="text-xs text-red-600">{c.last_error}</p>}
              <p className="text-xs text-slate-500">Last order sync: {dateTime(c?.last_order_sync_at)} · Last stock push: {dateTime(c?.last_stock_push_at)}</p>
              {info.id === "shopify" && <ShopifyActions connected={c?.status !== "not_connected"} />}
              {c && (
                <ActionForm action={saveChannel} className="space-y-3 border-t border-slate-100 pt-3">
                  <input type="hidden" name="id" value={c.id} />
                  <div className="grid grid-cols-3 items-end gap-3 text-sm">
                    <label>Fee %<input name="default_fee_percent" type="number" step="0.001" defaultValue={c.default_fee_percent} className="input mt-1" /></label>
                    <label>Fixed fee £<input name="default_fixed_fee" type="number" step="0.01" defaultValue={c.default_fixed_fee} className="input mt-1" /></label>
                    <label className="flex items-center gap-2 pb-2"><input name="enabled" type="checkbox" defaultChecked={c.enabled} /> Send stock</label>
                  </div>
                </ActionForm>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
