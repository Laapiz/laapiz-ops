import { createClient } from "@/lib/supabase/server";
import { signOut } from "../login/actions";
import { Nav } from "./nav";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  const { data: member } = userId
    ? await supabase.from("ops_team").select("role").eq("user_id", userId).maybeSingle()
    : { data: null };

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-slate-200 bg-white p-4 md:w-56 md:border-b-0 md:border-r">
        <div className="mb-4 font-semibold">Laapiz Ops</div>
        <Nav />
        <form action={signOut} className="mt-6 hidden md:block">
          <p className="mb-2 truncate text-xs text-slate-500">{String(claims?.claims?.email ?? "")}</p>
          <button className="text-sm text-slate-500 hover:text-slate-800">Sign out</button>
        </form>
      </aside>
      <main className="flex-1 p-4 md:p-8">
        {member ? children : (
          <div className="card max-w-lg">
            <h1 className="text-lg font-semibold">Waiting for access</h1>
            <p className="mt-2 text-sm text-slate-600">
              Your account isn&apos;t on the team yet. Ask the owner to add you, then refresh this page.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
