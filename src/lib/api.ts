import type { Scores } from "./core/selection";
import type { Candidate, Word } from "./core/types";

export type ApiFailure = { step: string; cause: string; action: string; /** Panne passagère : la demande peut être relancée telle quelle. */ retry?: boolean };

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

/** Attentes avant de redemander quand Gemini est saturé. */
const DELAYS = [20_000, 45_000, 90_000];

function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Annulé", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function post<T>(path: string, body: unknown, signal?: AbortSignal, onWait?: () => void, delays = DELAYS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok && data !== null) return data as T;
    const failure = data as ApiFailure | null;
    if ((failure?.retry || response.status === 504) && attempt < delays.length) {
      onWait?.();
      await pause(delays[attempt]!, signal);
      continue;
    }
    throw new StepError(
      failure?.cause
        ? failure
        : { step: path, cause: `Réponse ${response.status} du serveur.`, action: "Réessaie dans un instant." },
    );
  }
}
