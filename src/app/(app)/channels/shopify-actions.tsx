"use client";

import { useState, useTransition } from "react";
import { shopifyImportProducts, shopifyPushStock, shopifySyncOrders } from "./actions";

type R = { ok?: string; error?: string };

export function ShopifyActions({ connected }: { connected: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<R | null>(null);
  const run = (fn: () => Promise<R>) => start(async () => setMsg(await fn()));
  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap gap-2">
        <a href="/api/shopify/install" className={connected ? "btn-secondary" : "btn"}>{connected ? "Reconnect" : "Connect Shopify"}</a>
        {connected && (
          <>
            <button className="btn-secondary" disabled={pending} onClick={() => run(shopifyImportProducts)}>Import products</button>
            <button className="btn-secondary" disabled={pending} onClick={() => run(shopifySyncOrders)}>Sync orders now</button>
            <button className="btn-secondary" disabled={pending} onClick={() => run(shopifyPushStock)}>Send stock now</button>
          </>
        )}
      </div>
      {pending && <p className="text-sm text-slate-500">Working…</p>}
      {msg?.ok && <p className="text-sm text-green-700">{msg.ok}</p>}
      {msg?.error && <p className="text-sm text-red-600">{msg.error}</p>}
    </div>
  );
}
