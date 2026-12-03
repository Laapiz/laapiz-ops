import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Email confirmation and password-reset links land here with ?code=...
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/", url.origin));
  }
  // The email is confirmed even if this browser can't finish the sign-in, so just ask them to sign in.
  return NextResponse.redirect(new URL("/login?confirmed=1", url.origin));
}
