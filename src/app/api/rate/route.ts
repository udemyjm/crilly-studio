import type { Part } from "@google/genai";
import { z } from "zod";
import { generateJson } from "@/server/gemini";
import { ratePrompt } from "@/server/prompts";
import { handle } from "@/server/route";
import { content, length, Ratings } from "@/server/schemas";

export const maxDuration = 300;

const Input = z.object({
  content,
  length,
  candidates: z
    .array(
      z.object({
        number: z.number().int(),
        from: z.number(),
        start: z.number(),
        end: z.number(),
        transcript: z.string().max(20_000),
        audio: z.string().max(1_500_000).nullable(),
        frames: z.array(z.string().max(200_000)).max(8),
      }),
    )
    .min(1)
    .max(6),
});

export const POST = handle("Notation", Input, async (input) => {
  const parts: Part[] = [{ text: ratePrompt(input.content, input.length) }];
  for (const c of input.candidates) {
    parts.push({
      text: `--- Candidat ${c.number} : l'audio commence à ${c.from.toFixed(1)} s, extrait proposé de ${c.start.toFixed(1)} à ${c.end.toFixed(1)} s ---\n${c.transcript}`,
    });
    if (c.audio) parts.push({ inlineData: { data: c.audio, mimeType: "audio/ogg" } });
    for (const frame of c.frames) parts.push({ inlineData: { data: frame, mimeType: "image/jpeg" } });
  }
  const { data, model } = await generateJson(parts, Ratings);
  return { ratings: data.ratings, model };
});
