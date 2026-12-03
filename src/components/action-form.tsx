"use client";

import { useActionState, type ReactNode } from "react";

type State = { ok?: string; error?: string } | null;

export function ActionForm({
  action, children, className, submit = "Save",
}: {
  action: (prev: State, f: FormData) => Promise<State>;
  children: ReactNode;
  className?: string;
  submit?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run} className={className}>
      {children}
      <div className="flex items-center gap-3">
        <button className="btn" disabled={pending}>{pending ? "Saving…" : submit}</button>
        {state?.error && <span className="text-sm text-red-600">{state.error}</span>}
        {state?.ok && <span className="text-sm text-green-700">{state.ok}</span>}
      </div>
    </form>
  );
}
