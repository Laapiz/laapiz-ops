"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { readAgain } from "../actions";

export function ReadAgainButton({ invoiceId }: { invoiceId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className="btn-secondary" disabled={pending}
        onClick={() => {
          if (!confirm("Read the invoice again? This replaces the lines below.")) return;
          start(async () => { setMsg(await readAgain(invoiceId)); router.refresh(); });
        }}>
        {pending ? "Reading…" : "Read again"}
      </button>
      {msg?.ok && <span className="text-sm text-green-700">{msg.ok}</span>}
    </div>
  );
}
