import { z } from "zod";
import { generateJson } from "@/server/gemini";
import { youtubePrompt } from "@/server/prompts";
import { handle } from "@/server/route";
import { Candidates, content } from "@/server/schemas";

export const maxDuration = 300;

const Input = z.object({
  content,
  count: z.number().int().min(1).max(15),
  url: z.string().regex(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/),
  from: z.number().int().min(0),
  to: z.number().int().positive(),
});

export const POST = handle("Analyse de la vidéo", Input, async ({ url, from, to, count, content }) => {
  const { data, model } = await generateJson(
    [
      { fileData: { fileUri: url }, videoMetadata: { startOffset: `${from}s`, endOffset: `${to}s` } },
      { text: youtubePrompt(content, count, from, to) },
    ],
    Candidates,
  );
  return { candidates: data.clips.filter((c) => c.start >= from - 1 && c.end <= to + 1), model };
});
