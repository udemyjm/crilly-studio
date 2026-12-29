import { z } from "zod";
import { MediaResolution, ThinkingLevel } from "@google/genai";
import { generateJson } from "@/server/gemini";
import { previewPrompt } from "@/server/prompts";
import { handle } from "@/server/route";
import { PreviewScan } from "@/server/schemas";

export const maxDuration = 300;

const Input = z
  .object({
    url: z.string().regex(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/),
    from: z.number().int().min(0),
    to: z.number().int().positive(),
  })
  .refine((i) => i.to > i.from && i.to - i.from <= 200);

/** Mini-analyse d'un extrait pour l'aperçu : mots horodatés et position de la personne qui parle. */
export const POST = handle("Aperçu", Input, async ({ url, from, to }) => {
  const { data } = await generateJson(
    [
      { fileData: { fileUri: url }, videoMetadata: { startOffset: `${from}s`, endOffset: `${to}s`, fps: 1 } },
      { text: previewPrompt(from, to) },
    ],
    PreviewScan,
    { mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW, thinking: ThinkingLevel.LOW },
  );
  // Le modèle compte parfois depuis le début de l'extrait et non de la vidéo.
  const last = Math.max(0, ...data.words.map((w) => w.start));
  const offset = from > 0 && last < from ? from : 0;
  return {
    words: data.words.map((w) => ({ word: w.word, start: w.start + offset, end: w.end + offset })),
    faces: data.faces.map((f) => ({ t: f.t + offset, x: Math.min(1, Math.max(0, f.x)) })),
  };
});
