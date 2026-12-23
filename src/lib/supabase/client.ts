import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/database.types";
import { supabaseEnv } from "./env";

export function browserClient() {
  const env = supabaseEnv();
  if (!env) throw new Error("Supabase n'est pas configuré.");
  return createBrowserClient<Database>(env.url, env.key);
}
