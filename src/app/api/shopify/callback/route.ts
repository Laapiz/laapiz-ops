import { NextResponse, type NextRequest } from "next/server";
import { exchangeCode, registerWebhooks, validQueryHmac, shopDomain } from "@/lib/channels/shopify";
import { adminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const back = (q: string) => NextResponse.redirect(new URL(`/channels?${q}`, url.origin));
  const p = url.searchParams;
  if (!validQueryHmac(p)) return back(`shopify_error=${encodeURIComponent("Shopify's reply couldn't be verified.")}`);
  if (p.get("shop") !== shopDomain()) return back(`shopify_error=${encodeURIComponent("That reply came from a different store.")}`);
  if (!p.get("state") || p.get("state") !== request.cookies.get("shopify_state")?.value) {
    return back(`shopify_error=${encodeURIComponent("The sign-in expired. Click Connect again.")}`);
  }
  try {
    await exchangeCode(p.get("code") ?? "");
    await registerWebhooks(url.origin);
    await adminClient().from("ops_channels").update({ status: "connected", last_error: null }).eq("id", "shopify");
    const res = back("shopify=connected");
    res.cookies.delete("shopify_state");
    return res;
  } catch (e) {
    return back(`shopify_error=${encodeURIComponent(e instanceof Error ? e.message : "Shopify sign-in failed.")}`);
  }
}
