"use client";

import { Suspense, useActionState, useState } from "react";
import { useSearchParams } from "next/navigation";
import { signIn, signUp } from "./actions";

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const confirmed = useSearchParams().get("confirmed");
  const [state, action, pending] = useActionState(mode === "in" ? signIn : signUp, null);

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form action={action} className="card w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-xl font-semibold">Laapiz Ops</h1>
          <p className="text-sm text-slate-500">{mode === "in" ? "Sign in to your dashboard" : "Create your account"}</p>
        </div>
        <label className="block space-y-1 text-sm">
          <span>Email</span>
          <input name="email" type="email" required className="input" autoComplete="email" />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Password</span>
          <input name="password" type="password" required minLength={10} className="input"
            autoComplete={mode === "in" ? "current-password" : "new-password"} />
        </label>
        {confirmed && !state && <p className="text-sm text-green-700">Email confirmed. Sign in to continue.</p>}
        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
        <button className="btn w-full" disabled={pending}>{mode === "in" ? "Sign in" : "Create account"}</button>
        <button type="button" className="w-full text-sm text-indigo-600"
          onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "First time? Create the owner account" : "Already have an account? Sign in"}
        </button>
      </form>
    </main>
  );
}
