import "server-only";
import { z } from "zod";

export const content = z.enum(["youtube", "gaming"]);

export const Candidates = z.object({
  clips: z.array(
    z.object({
      title: z.string(),
      reason: z.string(),
      description: z.string(),
      score: z.number(),
      start: z.number(),
      end: z.number(),
    }),
  ),
});

export const Ratings = z.object({
  ratings: z.array(
    z.object({
      candidate: z.number().int(),
      hook: z.number(),
      payoff: z.number(),
      autonomy: z.number(),
      energy: z.number(),
      start: z.number(),
      end: z.number(),
      title: z.string(),
      reason: z.string(),
      description: z.string(),
    }),
  ),
});
