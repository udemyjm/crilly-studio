import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { ApiFailure } from "@/lib/api";
import { createClient } from "@/lib/supabase/server";
import { AppError, statusOf } from "./gemini";

export function explain(step: string, error: unknown): { body: ApiFailure; status: number } {
  if (error instanceof AppError) {
    return { body: { step: error.step, cause: error.message, action: error.action }, status: error.status };
  }
  const status = statusOf(error);
  const busy = [500, 502, 503, 504].includes(status ?? 0);
  const detail = busy
    ? `Les serveurs Gemini de Google sont saturés (erreur ${status}).`
    : (error instanceof Error ? error.message : String(error)).slice(0, 400);
  const action =
    status === 429
      ? "Quota Gemini atteint : attends une minute, ou demain si le quota du jour est épuisé."
      : status === 401 || status === 403
        ? "Vérifie la clé GEMINI_API_KEY dans Vercel."
        : busy
          ? "Plusieurs essais automatiques ont échoué : relance dans quelques minutes, les étapes déjà faites sont conservées."
          : "Réessaie. Les étapes déjà faites sont conservées.";
  return { body: { step, cause: detail, action, retry: busy }, status: status && status >= 400 ? status : 500 };
}

type Client = NonNullable<Awaited<ReturnType<typeof createClient>>>;

/** Route POST réservée aux comptes connectés, avec corps validé et erreurs lisibles. */
export function handle<T extends z.ZodType>(
  step: string,
  schema: T,
  run: (input: z.infer<T>, context: { supabase: Client; userId: string }) => Promise<unknown>,
) {
  return async (request: Request) => {
    try {
      const supabase = await createClient();
      const { data } = (await supabase?.auth.getClaims()) ?? { data: null };
      if (!supabase || !data?.claims) throw new AppError(step, "Session expirée.", "Reconnecte-toi.", 401);
      const parsed = schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) throw new AppError(step, "Requête invalide.", "Recharge la page et recommence.", 400);
      return NextResponse.json(await run(parsed.data, { supabase, userId: data.claims.sub }));
    } catch (error) {
      console.error(step, error);
      const { body, status } = explain(step, error);
      return NextResponse.json(body, { status });
    }
  };
}
