import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { isMember } from "@/lib/auth";
import { accessToken, installUrl, registerWebhooks } from "@/lib/channels/shopify";
import { adminClient } from "@/lib/supabase/admin";

// "Connect Shopify": use the client credentials grant when Shopify allows it,
// otherwise send the owner to Shopify to approve the app.
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const back = (q: string) => NextResponse.redirect(new URL(`/channels?${q}`, origin));
  if (!(await isMember())) return NextResponse.redirect(new URL("/login", origin));
  for (const k of ["SHOPIFY_STORE_DOMAIN", "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!process.env[k]) return back(`shopify_error=${encodeURIComponent(`${k} isn't set in Vercel yet.`)}`);
  }

  try {
    await accessToken();
    await registerWebhooks(origin);
    await adminClient().from("ops_channels").update({ status: "connected", last_error: null }).eq("id", "shopify");
    return back("shopify=connected");
  } catch {
    const state = crypto.randomUUID();
    const res = NextResponse.redirect(installUrl(origin, state));
    res.cookies.set("shopify_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/" });
    return res;
  }
}
