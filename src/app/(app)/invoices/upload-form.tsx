"use client";

import { useActionState } from "react";
import { uploadInvoice } from "./actions";

export function UploadForm() {
  const [state, action, pending] = useActionState(uploadInvoice, null);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <input name="file" type="file" accept="application/pdf,.csv,text/csv,image/jpeg,image/png,image/webp" required className="input" />
        <input name="supplier_name" placeholder="Supplier (optional, read from the invoice)" className="input" />
      </div>
      <div className="flex items-center gap-3">
        <button className="btn" disabled={pending}>{pending ? "Reading invoice…" : "Upload and read"}</button>
        {state?.error && <span className="text-sm text-red-600">{state.error}</span>}
      </div>
    </form>
  );
}
