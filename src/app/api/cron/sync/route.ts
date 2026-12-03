import { syncShopifyOrders, pushStock } from "@/lib/channels/sync";

// Daily safety net in case a webhook was missed. Vercel Cron sends CRON_SECRET.
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("unauthorised", { status: 401 });
  }
  const result: Record<string, unknown> = {};
  try { result.shopifyOrders = await syncShopifyOrders(); } catch (e) { result.shopifyError = String(e); }
  result.stockPushed = await pushStock();
  return Response.json(result);
}
