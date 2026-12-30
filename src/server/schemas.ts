import "server-only";
import { z } from "zod";

export const content = z.enum(["youtube", "gaming"]);

export const length = z
  .object({ min: z.number().int().min(10).max(175), max: z.number().int().min(15).max(180) })
  .refine((l) => l.max > l.min);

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

export const PreviewScan = z.object({
  words: z.array(z.object({ word: z.string(), start: z.number(), end: z.number() })),
  faces: z.array(z.object({ t: z.number(), x: z.number() })),
});

/** Extraits déjà refusés par l'utilisateur. */
export const avoid = z.array(z.object({ start: z.number(), end: z.number() })).max(100).default([]);
