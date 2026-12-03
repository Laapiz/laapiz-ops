import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { gbp, dateTime } from "@/lib/format";
import { UploadForm } from "./upload-form";

const STATUS: Record<string, string> = {
  uploaded: "Needs lines", extracted: "Ready to check", posted: "Added to stock", failed: "Couldn't read",
};

export default async function InvoicesPage() {
  const supabase = await createClient();
  const { data } = await supabase.from("ops_invoices").select("*").order("created_at", { ascending: false }).limit(100);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Supplier invoices</h1>
      <section className="card max-w-3xl">
        <h2 className="mb-1 font-semibold">Upload an invoice</h2>
        <p className="mb-3 text-sm text-slate-500">Upload the supplier&apos;s PDF invoice or a CSV export. The lines are read for you for free; check them, then add them to stock. Photos and scanned PDFs need the optional AI reader.</p>
        <UploadForm />
      </section>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Uploaded</th><th>Supplier</th><th>Invoice no.</th><th>Status</th><th className="text-right">Total</th></tr></thead>
          <tbody>
            {(data ?? []).length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">No invoices yet.</td></tr>}
            {(data ?? []).map((i) => (
              <tr key={i.id}>
                <td><Link className="text-indigo-700 hover:underline" href={`/invoices/${i.id}`}>{dateTime(i.created_at)}</Link></td>
                <td>{i.supplier_name || i.file_name}</td>
                <td>{i.invoice_number}</td>
                <td>{STATUS[i.status] ?? i.status}</td>
                <td className="text-right">{gbp(i.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
