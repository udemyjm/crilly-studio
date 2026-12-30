import { z } from "zod";
import { generateJson } from "@/server/gemini";
import { avoidPrompt, scoutPrompt } from "@/server/prompts";
import { handle } from "@/server/route";
import { avoid, Candidates, content, length } from "@/server/schemas";

export const maxDuration = 300;

const Input = z.object({ avoid, content, length, count: z.number().int().min(1).max(30), transcript: z.string().min(1).max(600_000) });

export const POST = handle("Repérage", Input, async (input) => {
  const { data, model } = await generateJson([{ text: scoutPrompt(input.content, input.count, input.transcript, input.length) + avoidPrompt(input.avoid) }], Candidates);
  return { candidates: data.clips, model };
});
