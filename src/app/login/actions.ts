"use server";

import { redirect } from "next/navigation";
import { loginErrorMessage } from "@/lib/auth-errors";
import { createClient } from "@/lib/supabase/server";

export type LoginState = { error: string | null };

export async function signIn(_: LoginState, form: FormData): Promise<LoginState> {
  const supabase = await createClient();
  if (!supabase) return { error: "Supabase n'est pas configuré sur ce déploiement." };

  const { error } = await supabase.auth.signInWithPassword({
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
  });
  if (error) return { error: loginErrorMessage(error.code) };
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase?.auth.signOut();
  redirect("/login");
}
