"use client";

import { useActionState } from "react";
import { signIn, type LoginState } from "./actions";

const initial: LoginState = { error: null };
const field =
  "w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none focus:border-yellow-400";

export default function LoginPage() {
  const [state, action, pending] = useActionState(signIn, initial);

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-4">
      <h1 className="text-2xl font-bold">Crilly Studio</h1>
      <form action={action} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Email
          <input className={field} type="email" name="email" autoComplete="email" required />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Mot de passe
          <input className={field} type="password" name="password" autoComplete="current-password" required />
        </label>
        {state.error && (
          <p role="alert" className="text-sm text-red-400">
            {state.error}
          </p>
        )}
        <button
          className="rounded-lg bg-yellow-400 px-3 py-2 font-semibold text-zinc-950 disabled:opacity-50"
          disabled={pending}
        >
          {pending ? "Connexion…" : "Se connecter"}
        </button>
      </form>
    </main>
  );
}
