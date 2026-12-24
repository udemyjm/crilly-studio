import Home from "@/components/Home";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./login/actions";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const supabase = await createClient();
  if (!supabase) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <h1 className="text-2xl font-bold">Configuration manquante</h1>
        <p className="mt-2 text-zinc-400">
          Ajoute NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY dans Vercel, puis
          redéploie.
        </p>
      </main>
    );
  }

  const { data: projects, error } = await supabase.from("projects").select("*").order("created_at", { ascending: false });

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Crilly Studio</h1>
        <form action={signOut}>
          <button className="text-sm text-zinc-400 hover:text-zinc-100">Déconnexion</button>
        </form>
      </header>
      {error ? (
        <p role="alert" className="mt-8 text-red-400">
          Lecture des projets impossible : {error.message}. Vérifie que la migration est appliquée.
        </p>
      ) : (
        <Home projects={projects} />
      )}
    </main>
  );
}
