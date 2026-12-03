import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { gbp } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { createProduct } from "./actions";

export default async function ProductsPage({ searchParams }: PageProps<"/products">) {
  const { q, filter } = await searchParams;
  const supabase = await createClient();
  let query = supabase
    .from("ops_products")
    .select("id, sku, title, barcode, brand, stock_on_hand, reorder_level, avg_cost, ops_listings(channel_id)")
    .eq("archived", false)
    .order("sku");
  if (typeof q === "string" && q) query = query.or(`sku.ilike.%${q.replace(/[%,()]/g, "")}%,title.ilike.%${q.replace(/[%,()]/g, "")}%,barcode.eq.${q.replace(/[%,()]/g, "")}`);
  const { data } = await query;
  const rows = (data ?? []).filter((p) => filter !== "low" || p.stock_on_hand <= p.reorder_level);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Products & stock</h1>
        <form className="flex gap-2">
          <input name="q" defaultValue={typeof q === "string" ? q : ""} placeholder="SKU, title or barcode" className="input w-64" />
          <button className="btn-secondary">Search</button>
          <Link href={filter === "low" ? "/products" : "/products?filter=low"} className="btn-secondary">{filter === "low" ? "Show all" : "Low stock only"}</Link>
        </form>
      </div>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>SKU</th><th>Product</th><th>Barcode</th><th>Listed on</th><th className="text-right">In stock</th><th className="text-right">Avg cost</th><th className="text-right">Value</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-slate-500">No products yet. Add one below or upload a supplier invoice.</td></tr>}
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="font-mono text-xs"><Link href={`/products/${p.id}`} className="text-indigo-700 hover:underline">{p.sku}</Link></td>
                <td>{p.title}</td>
                <td className="font-mono text-xs">{p.barcode}</td>
                <td className="text-xs text-slate-500">{[...new Set((p.ops_listings ?? []).map((l) => l.channel_id))].join(", ") || "–"}</td>
                <td className={`text-right ${p.stock_on_hand <= p.reorder_level ? "font-semibold text-red-600" : ""}`}>{p.stock_on_hand}</td>
                <td className="text-right">{gbp(p.avg_cost)}</td>
                <td className="text-right">{gbp(Math.max(p.stock_on_hand, 0) * Number(p.avg_cost))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="card max-w-3xl">
        <h2 className="mb-3 font-semibold">Add a product</h2>
        <ActionForm action={createProduct} submit="Add product" className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <input name="sku" required placeholder="Your SKU *" className="input" />
            <input name="title" placeholder="Title" className="input" />
            <input name="barcode" placeholder="Barcode (EAN/UPC)" className="input" />
            <input name="brand" placeholder="Brand" className="input" />
            <input name="opening_stock" type="number" placeholder="Opening stock" className="input" />
            <input name="unit_cost" type="number" step="0.0001" placeholder="Unit cost £" className="input" />
            <input name="reorder_level" type="number" placeholder="Reorder when stock falls to" className="input" />
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
