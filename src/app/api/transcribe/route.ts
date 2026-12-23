import { z } from "zod";
import { AppError } from "@/server/gemini";
import { handle } from "@/server/route";
import { transcribe } from "@/server/transcribe";

export const maxDuration = 300;

const Input = z.object({ path: z.string().max(300), language: z.string().regex(/^(auto|[a-z]{2}(-[A-Z]{2})?)$/) });

export const POST = handle("Transcription", Input, async ({ path, language }, { supabase, userId }) => {
  if (!path.startsWith(`${userId}/`)) throw new AppError("Transcription", "Fichier refusé.", "Recommence l'import.", 403);
  const { data, error } = await supabase.storage.from("audio").download(path);
  if (error) throw new AppError("Transcription", `Audio introuvable : ${error.message}`, "Relance l'analyse.", 404);
  const result = await transcribe(data, language);
  await supabase.storage.from("audio").remove([path]);
  return result;
});
