import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LinesEditor } from "./lines-editor";
import { ReadAgainButton } from "./read-again";

export default async function InvoicePage({ params }: PageProps<"/invoices/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: inv }, { data: lines }, { data: products }] = await Promise.all([
    supabase.from("ops_invoices").select("*").eq("id", id).maybeSingle(),
    supabase.from("ops_invoice_lines").select("*").eq("invoice_id", id).order("position"),
    supabase.from("ops_products").select("id, sku, title").eq("archived", false).order("sku"),
  ]);
  if (!inv) notFound();

  const file = inv.file_path ? await supabase.storage.from("ops-invoices").createSignedUrl(inv.file_path, 3600) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-2xl font-semibold">Invoice {inv.invoice_number}</h1>
        <div className="flex flex-wrap gap-2">
        {inv.status !== "posted" && inv.file_path && <ReadAgainButton invoiceId={inv.id} />}
        {file?.data?.signedUrl && <a href={file.data.signedUrl} target="_blank" rel="noreferrer" className="btn-secondary">Open {inv.file_name}</a>}
        </div>
      </div>
      {inv.message && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{inv.message}</p>}
      <LinesEditor
        key={(lines ?? []).map((l) => l.id).join(",") + inv.status}
        invoice={{ id: inv.id, status: inv.status, supplier_name: inv.supplier_name, invoice_number: inv.invoice_number, shipping: Number(inv.shipping ?? 0), total: inv.total === null ? null : Number(inv.total), subtotal: inv.subtotal === null ? null : Number(inv.subtotal) }}
        initialLines={(lines ?? []).map((l) => ({
          id: l.id, description: l.description, supplier_code: l.supplier_code ?? "", barcode: l.barcode ?? "",
          qty: l.qty, unit_cost: Number(l.unit_cost), pack: l.pack ?? 1, product_id: l.product_id, create_product: l.create_product, skip: l.skip,
        }))}
        products={products ?? []}
      />
    </div>
  );
}
