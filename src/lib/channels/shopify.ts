import "server-only";
import crypto from "node:crypto";
import { adminClient } from "@/lib/supabase/admin";

export const SHOPIFY_API_VERSION = "2026-10";
export const SHOPIFY_SCOPES = [
  "read_orders", "read_products", "read_inventory", "write_inventory", "read_locations",
  "read_merchant_managed_fulfillment_orders", "write_merchant_managed_fulfillment_orders",
].join(",");
export const WEBHOOK_TOPICS = ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_CANCELLED", "ORDERS_FULFILLED"] as const;

export function shopDomain() {
  const raw = (process.env.SHOPIFY_STORE_DOMAIN ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!raw) throw new Error("SHOPIFY_STORE_DOMAIN isn't set in Vercel.");
  return raw.endsWith(".myshopify.com") ? raw : `${raw}.myshopify.com`;
}

type Secret = { access_token?: string; expires_at?: number; source?: "oauth" | "client_credentials"; location_id?: string };

async function readSecret(): Promise<Secret> {
  const { data } = await adminClient().from("ops_channel_secrets").select("data").eq("channel_id", "shopify").maybeSingle();
  return (data?.data as Secret) ?? {};
}
export async function writeSecret(patch: Secret) {
  const cur = await readSecret();
  await adminClient().from("ops_channel_secrets").upsert({ channel_id: "shopify", data: { ...cur, ...patch }, updated_at: new Date().toISOString() });
}

// Token order: a token pasted into Vercel, a token from the "Connect" sign-in,
// then the client credentials grant (only for stores in the same Dev Dashboard organisation).
export async function accessToken(): Promise<string> {
  if (process.env.SHOPIFY_ADMIN_TOKEN) return process.env.SHOPIFY_ADMIN_TOKEN;
  const s = await readSecret();
  if (s.access_token && (!s.expires_at || s.expires_at > Date.now() + 60_000)) return s.access_token;

  const res = await fetch(`https://${shopDomain()}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.SHOPIFY_CLIENT_ID ?? "",
      client_secret: process.env.SHOPIFY_CLIENT_SECRET ?? "",
    }),
  });
  if (!res.ok) throw new Error("Shopify isn't connected yet. Click Connect on the Channels page.");
  const j = (await res.json()) as { access_token: string; expires_in?: number };
  await writeSecret({ access_token: j.access_token, expires_at: j.expires_in ? Date.now() + j.expires_in * 1000 : undefined, source: "client_credentials" });
  return j.access_token;
}

export async function gql<T = unknown>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`https://${shopDomain()}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await accessToken() },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401) {
    await writeSecret({ access_token: undefined, expires_at: undefined });
    throw new Error("Shopify rejected the access token. Click Connect on the Channels page again.");
  }
  const j = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (j.errors?.length) throw new Error(`Shopify: ${j.errors.map((e) => e.message).join("; ")}`);
  return j.data as T;
}

// --- OAuth (authorization code grant) -------------------------------------

export function installUrl(origin: string, state: string) {
  const u = new URL(`https://${shopDomain()}/admin/oauth/authorize`);
  u.searchParams.set("client_id", process.env.SHOPIFY_CLIENT_ID ?? "");
  u.searchParams.set("scope", SHOPIFY_SCOPES);
  u.searchParams.set("redirect_uri", `${origin}/api/shopify/callback`);
  u.searchParams.set("state", state);
  return u.toString();
}

export function validQueryHmac(params: URLSearchParams) {
  const hmac = params.get("hmac") ?? "";
  const msg = [...params.entries()].filter(([k]) => k !== "hmac" && k !== "signature")
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const digest = crypto.createHmac("sha256", process.env.SHOPIFY_CLIENT_SECRET ?? "").update(msg).digest("hex");
  return hmac.length === digest.length && crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(digest));
}

export function validWebhookHmac(rawBody: string, header: string | null) {
  if (!header) return false;
  const digest = crypto.createHmac("sha256", process.env.SHOPIFY_CLIENT_SECRET ?? "").update(rawBody, "utf8").digest("base64");
  return header.length === digest.length && crypto.timingSafeEqual(Buffer.from(header), Buffer.from(digest));
}

export async function exchangeCode(code: string) {
  const res = await fetch(`https://${shopDomain()}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: process.env.SHOPIFY_CLIENT_ID, client_secret: process.env.SHOPIFY_CLIENT_SECRET, code }),
  });
  if (!res.ok) throw new Error(`Shopify sign-in failed (${res.status}).`);
  const j = (await res.json()) as { access_token: string; expires_in?: number };
  await writeSecret({ access_token: j.access_token, expires_at: j.expires_in ? Date.now() + j.expires_in * 1000 : undefined, source: "oauth" });
}

// --- Webhooks ----------------------------------------------------------------

export async function registerWebhooks(origin: string) {
  const url = `${origin}/api/shopify/webhook`;
  const existing = await gql<{ webhookSubscriptions: { nodes: { id: string; topic: string; endpoint: { callbackUrl?: string } }[] } }>(
    `{ webhookSubscriptions(first: 50) { nodes { id topic endpoint { ... on WebhookHttpEndpoint { callbackUrl } } } } }`,
  );
  for (const topic of WEBHOOK_TOPICS) {
    if (existing.webhookSubscriptions.nodes.some((n) => n.topic === topic && n.endpoint.callbackUrl === url)) continue;
    const r = await gql<{ webhookSubscriptionCreate: { userErrors: { message: string }[] } }>(
      `mutation($topic: WebhookSubscriptionTopic!, $url: URL!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) { userErrors { message } }
      }`,
      { topic, url },
    );
    if (r.webhookSubscriptionCreate.userErrors.length) throw new Error(`Webhook ${topic}: ${r.webhookSubscriptionCreate.userErrors[0].message}`);
  }
}

// --- Orders ------------------------------------------------------------------

type ShopifyOrder = {
  id: string; name: string; createdAt: string; cancelledAt: string | null;
  displayFulfillmentStatus: string; displayFinancialStatus: string | null;
  currencyCode: string;
  subtotalPriceSet: { shopMoney: { amount: string } };
  totalShippingPriceSet: { shopMoney: { amount: string } };
  shippingAddress: { name: string | null; address1: string | null; address2: string | null; city: string | null; zip: string | null; countryCodeV2: string | null } | null;
  lineItems: { nodes: { sku: string | null; title: string; quantity: number; originalUnitPriceSet: { shopMoney: { amount: string } } }[] };
};

const ORDER_FIELDS = `id name createdAt cancelledAt displayFulfillmentStatus displayFinancialStatus currencyCode
  subtotalPriceSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } }
  shippingAddress { name address1 address2 city zip countryCodeV2 }
  lineItems(first: 100) { nodes { sku title quantity originalUnitPriceSet { shopMoney { amount } } } }`;

export function toOpsOrder(o: ShopifyOrder) {
  const fs = o.displayFulfillmentStatus;
  const status = o.cancelledAt ? "cancelled"
    : o.displayFinancialStatus === "REFUNDED" ? "refunded"
    : fs === "FULFILLED" ? "shipped"
    : fs === "PARTIALLY_FULFILLED" || fs === "IN_PROGRESS" ? "processing" : "new";
  return {
    channel_id: "shopify",
    external_order_id: o.name,
    status,
    fulfilment: "merchant",
    ordered_at: o.createdAt,
    buyer_name: o.shippingAddress?.name ?? "",
    ship_to: o.shippingAddress ?? {},
    currency: o.currencyCode,
    items_total: Number(o.subtotalPriceSet.shopMoney.amount),
    shipping_paid: Number(o.totalShippingPriceSet.shopMoney.amount),
    raw: { id: o.id },
    lines: o.lineItems.nodes.map((l) => ({
      external_sku: l.sku ?? "", title: l.title, qty: l.quantity, unit_price: Number(l.originalUnitPriceSet.shopMoney.amount),
    })),
  };
}

export async function fetchOrderByGid(gid: string) {
  const d = await gql<{ order: ShopifyOrder | null }>(`query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`, { id: gid });
  return d.order;
}

export async function fetchOrdersSince(sinceIso: string) {
  const out: ShopifyOrder[] = [];
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const d: { orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } = await gql(
      `query($q: String!, $after: String) { orders(first: 50, after: $after, query: $q, sortKey: UPDATED_AT) {
        nodes { ${ORDER_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
      { q: `updated_at:>'${sinceIso}'`, after },
    );
    out.push(...d.orders.nodes);
    if (!d.orders.pageInfo.hasNextPage) break;
    after = d.orders.pageInfo.endCursor;
  }
  return out;
}

// --- Products & stock -----------------------------------------------------------

export type ShopifyVariant = { id: string; sku: string | null; barcode: string | null; title: string; price: string; inventoryQuantity: number | null;
  product: { title: string; vendor: string; featuredMedia: { preview: { image: { url: string } | null } | null } | null };
  inventoryItem: { id: string; tracked: boolean } };

export async function fetchAllVariants() {
  const out: ShopifyVariant[] = [];
  let after: string | null = null;
  for (let page = 0; page < 40; page++) {
    const d: { productVariants: { nodes: ShopifyVariant[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } = await gql(
      `query($after: String) { productVariants(first: 100, after: $after) {
        nodes { id sku barcode title price inventoryQuantity product { title vendor featuredMedia { preview { image { url } } } } inventoryItem { id tracked } }
        pageInfo { hasNextPage endCursor } } }`,
      { after },
    );
    out.push(...d.productVariants.nodes);
    if (!d.productVariants.pageInfo.hasNextPage) break;
    after = d.productVariants.pageInfo.endCursor;
  }
  return out;
}

export async function primaryLocationId() {
  const s = await readSecret();
  if (s.location_id) return s.location_id;
  const d = await gql<{ locations: { nodes: { id: string; isActive: boolean; fulfillsOnlineOrders: boolean }[] } }>(
    `{ locations(first: 20) { nodes { id isActive fulfillsOnlineOrders } } }`,
  );
  const loc = d.locations.nodes.find((l) => l.isActive && l.fulfillsOnlineOrders) ?? d.locations.nodes[0];
  if (!loc) throw new Error("No Shopify location found to hold stock.");
  await writeSecret({ location_id: loc.id });
  return loc.id;
}

export async function setAvailable(items: { inventoryItemId: string; quantity: number }[]) {
  if (!items.length) return;
  const locationId = await primaryLocationId();
  for (let i = 0; i < items.length; i += 100) {
    const batch = items.slice(i, i + 100);
    const r = await gql<{ inventorySetQuantities: { userErrors: { message: string }[] } }>(
      `mutation($input: InventorySetQuantitiesInput!, $key: String!) {
        inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { message } }
      }`,
      { key: crypto.randomUUID(), input: { name: "available", reason: "correction",
        // changeFromQuantity: null = set the absolute number (this app is the source of truth for stock).
        quantities: batch.map((b) => ({ inventoryItemId: b.inventoryItemId, locationId, quantity: Math.max(0, b.quantity), changeFromQuantity: null })) } },
    );
    if (r.inventorySetQuantities.userErrors.length) throw new Error(`Shopify stock: ${r.inventorySetQuantities.userErrors[0].message}`);
  }
}
