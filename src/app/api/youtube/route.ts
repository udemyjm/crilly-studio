import { z } from "zod";
import { MediaResolution, ThinkingLevel } from "@google/genai";
import { generateJson } from "@/server/gemini";
import { avoidPrompt, youtubePrompt } from "@/server/prompts";
import { handle } from "@/server/route";
import { avoid, Candidates, content, length } from "@/server/schemas";

export const maxDuration = 300;

const Input = z.object({
  avoid,
  content,
  length,
  count: z.number().int().min(1).max(15),
  url: z.string().regex(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/),
  from: z.number().int().min(0),
  to: z.number().int().positive(),
});

export const POST = handle("Analyse de la vidéo", Input, async ({ url, from, to, count, content, length, avoid }) => {
  const { data, model } = await generateJson(
    [
      // Une image toutes les 2 s en basse résolution : la sélection repose surtout sur la parole.
      { fileData: { fileUri: url }, videoMetadata: { startOffset: `${from}s`, endOffset: `${to}s`, fps: 0.5 } },
      { text: youtubePrompt(content, count, from, to, length) + avoidPrompt(avoid) },
    ],
    Candidates,
    { mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW, thinking: ThinkingLevel.LOW },
  );
  return { candidates: data.clips.filter((c) => c.start >= from - 1 && c.end <= to + 1), model };
});
