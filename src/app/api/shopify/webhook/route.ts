import { fetchOrderByGid, toOpsOrder, validWebhookHmac } from "@/lib/channels/shopify";
import { importOrder } from "@/lib/channels/sync";

// Shopify calls this when an order is created, updated, cancelled or fulfilled.
export async function POST(request: Request) {
  const raw = await request.text();
  if (!validWebhookHmac(raw, request.headers.get("x-shopify-hmac-sha256"))) return new Response("bad signature", { status: 401 });
  const body = JSON.parse(raw) as { admin_graphql_api_id?: string };
  if (!body.admin_graphql_api_id) return new Response("ok");
  try {
    const order = await fetchOrderByGid(body.admin_graphql_api_id);
    if (order) await importOrder(toOpsOrder(order));
  } catch (e) {
    console.error("shopify webhook", e);
    return new Response("retry", { status: 500 }); // Shopify retries failed deliveries.
  }
  return new Response("ok");
}
