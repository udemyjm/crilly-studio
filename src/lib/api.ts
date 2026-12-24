import type { Scores } from "./core/selection";
import type { Candidate, Word } from "./core/types";

export type ApiFailure = { step: string; cause: string; action: string };

export class StepError extends Error {
  constructor(public failure: ApiFailure) {
    super(failure.cause);
  }
}

export type TranscribeReply = { words: Word[]; model: string; approximate: boolean };
export type ScoutReply = { candidates: Candidate[]; model: string };
export type Rating = Scores & {
  candidate: number;
  start: number;
  end: number;
  title: string;
  reason: string;
  description: string;
};
export type RateReply = { ratings: Rating[]; model: string };

export async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const failure = data as ApiFailure | null;
    throw new StepError(
      failure?.cause
        ? failure
        : { step: path, cause: `Réponse ${response.status} du serveur.`, action: "Réessaie dans un instant." },
    );
  }
  return data as T;
}
