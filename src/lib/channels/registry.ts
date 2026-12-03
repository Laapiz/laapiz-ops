import "server-only";

export type ChannelInfo = {
  id: "temu" | "amazon" | "ebay" | "tiktok" | "shopify";
  env: string[];
  howTo: string;
  approval: "instant" | "review";
};

// What each channel needs before orders and stock can sync.
export const CHANNELS: ChannelInfo[] = [
  {
    id: "shopify",
    env: ["SHOPIFY_STORE_DOMAIN", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET", "SUPABASE_SERVICE_ROLE_KEY"],
    howTo: "Create an app in the Shopify Dev Dashboard (dev.shopify.com) with the order, product, inventory and fulfilment scopes, add the keys to Vercel, then click Connect below.",
    approval: "instant",
  },
  {
    id: "amazon",
    env: ["AMAZON_SPAPI_CLIENT_ID", "AMAZON_SPAPI_CLIENT_SECRET", "AMAZON_SPAPI_REFRESH_TOKEN", "AMAZON_SELLER_ID"],
    howTo: "Seller Central → Apps and Services → Develop Apps. Your existing SP-API app can be reused; it needs the Orders, Listings and Direct-to-Consumer Shipping (for FBM buyer addresses) roles.",
    approval: "review",
  },
  {
    id: "ebay",
    env: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "EBAY_REFRESH_TOKEN"],
    howTo: "developer.ebay.com → create a production keyset, then generate a user token with the sell.fulfillment and sell.inventory scopes.",
    approval: "instant",
  },
  {
    id: "tiktok",
    env: ["TIKTOK_APP_KEY", "TIKTOK_APP_SECRET", "TIKTOK_ACCESS_TOKEN", "TIKTOK_SHOP_CIPHER"],
    howTo: "partner.tiktokshop.com → register as a developer, create a custom app for your own shop (UK), and authorise it. Approval can take several days.",
    approval: "review",
  },
  {
    id: "temu",
    env: ["TEMU_APP_KEY", "TEMU_APP_SECRET", "TEMU_ACCESS_TOKEN"],
    howTo: "Temu Seller Center → Partner Platform → apply for API access as a self-developed seller app, then authorise your shop. Approval can take a while.",
    approval: "review",
  },
];

export function missingEnv(c: ChannelInfo) {
  return c.env.filter((k) => !process.env[k]);
}
