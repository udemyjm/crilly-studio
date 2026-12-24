import { DEFAULT_LENGTH, type Candidate, type ClipLength, type Word } from "./types";

export const WEIGHTS = { hook: 0.35, payoff: 0.25, autonomy: 0.2, energy: 0.2 } as const;
export type Scores = Record<keyof typeof WEIGHTS, number>;

export function weightedScore(scores: Scores): number {
  const total = (Object.keys(WEIGHTS) as (keyof Scores)[]).reduce((sum, k) => sum + scores[k] * WEIGHTS[k], 0);
  return Math.max(1, Math.min(100, Math.round(total)));
}

export function overlap(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  return Math.max(0, shared) / Math.max(0.001, Math.min(a.end - a.start, b.end - b.start));
}

const endsSentence = (w: Word) => /[.?!…]["»”']?$/.test(w.word);

/** Un mot ouvre une phrase après une ponctuation finale ou une vraie pause. */
export function startsSentence(words: Word[], i: number): boolean {
  return i <= 0 || endsSentence(words[i - 1]!) || words[i]!.start - words[i - 1]!.end > 0.7;
}

function closesSentence(words: Word[], i: number): boolean {
  return i >= words.length - 1 || endsSentence(words[i]!) || words[i + 1]!.start - words[i]!.end > 0.7;
}

/**
 * Cale un extrait sur les mots, en phrases entières quand c'est possible, dans la durée demandée.
 * Renvoie null si les temps ne correspondent à rien (temps inventés).
 */
export function fitToWords<T extends Candidate>(clip: T, words: Word[], wanted: ClipLength = DEFAULT_LENGTH): T | null {
  const total = words.length;
  if (!total || !(clip.end > clip.start)) return null;
  if (clip.start >= words[total - 1]!.end || clip.end <= words[0]!.start) return null;

  let first = words.findIndex((w) => w.end > clip.start + 0.05);
  let last = -1;
  for (let i = total - 1; i >= 0; i--) {
    if (words[i]!.start < clip.end - 0.05) {
      last = i;
      break;
    }
  }
  if (first < 0 || last < 0) return null;
  last = Math.max(first, last);

  const max = wanted.max - 0.4;
  const length = (a: number, b: number) => words[b]!.end - words[a]!.start;

  // Début : revenir au début de la phrase s'il est proche.
  for (let i = first; i >= 0 && words[first]!.start - words[i]!.start <= 6; i--) {
    if (startsSentence(words, i)) {
      first = i;
      break;
    }
  }
  // Fin : terminer la phrase si cela reste court, sinon revenir à la précédente.
  let forward = last;
  while (forward < total - 1 && !closesSentence(words, forward) && length(first, forward + 1) <= max) forward++;
  if (closesSentence(words, forward) && length(first, forward) <= max) last = forward;
  while (length(first, last) > max && last > first) last--;
  if (!closesSentence(words, last)) {
    for (let i = last; i > first && length(first, i) >= wanted.min; i--) {
      if (closesSentence(words, i)) {
        last = i;
        break;
      }
    }
  }
  // Trop court : ajouter des phrases après, puis avant.
  while (length(first, last) < wanted.min && last < total - 1) {
    let next = last + 1;
    while (next < total - 1 && !closesSentence(words, next)) next++;
    if (length(first, next) > max) break;
    last = next;
  }
  while (length(first, last) < wanted.min && first > 0) {
    let previous = first - 1;
    while (previous > 0 && !startsSentence(words, previous)) previous--;
    if (length(previous, last) > max) break;
    first = previous;
  }
  // Derniers ajustements mot à mot (parole sans ponctuation).
  while (length(first, last) < wanted.min && last < total - 1 && length(first, last + 1) <= max) last++;

  const before = first > 0 ? words[first - 1]!.end : 0;
  const after = last < total - 1 ? words[last + 1]!.start : words[last]!.end + 0.3;
  const start = Math.max(before, words[first]!.start - 0.15, 0);
  const end = Math.min(Math.max(after, words[last]!.end), words[last]!.end + 0.25);
  const floor = Math.min(wanted.min, words[total - 1]!.end - words[0]!.start) - 1;
  if (end - start < floor) return null;
  return { ...clip, start: round(start), end: round(end), score: Math.max(1, Math.min(100, Math.round(clip.score))) };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Garde les meilleurs extraits sans chevauchement. Sans `words`, seuls les temps sont validés. */
export function selectClips<T extends Candidate>(
  candidates: T[],
  words: Word[] | null,
  count: number,
  wanted: ClipLength = DEFAULT_LENGTH,
): T[] {
  const kept: T[] = [];
  for (const candidate of [...candidates].sort((a, b) => b.score - a.score)) {
    const clip = words ? fitToWords(candidate, words, wanted) : fitTimes(candidate, wanted);
    if (clip && kept.every((other) => overlap(clip, other) < 0.35)) kept.push(clip);
    if (kept.length >= count) break;
  }
  return kept;
}

/** Sans transcription : on borne seulement la durée. */
function fitTimes<T extends Candidate>(c: T, { min, max }: ClipLength): T | null {
  const length = c.end - c.start;
  if (c.start < 0 || length < Math.min(10, min) || length > max + 30) return null;
  return { ...c, end: round(c.start + Math.min(max, Math.max(min, length))) };
}

export const AUTO_MAX = 15;

/** Sans nombre imposé : tous les extraits assez bons, trois au minimum s'il y en a. */
export function keepBest<T extends { score: number }>(sorted: T[], count: number, threshold: number): T[] {
  if (count) return sorted.slice(0, count);
  return sorted.filter((c, i) => i < 3 || c.score >= threshold).slice(0, AUTO_MAX);
}

/** Une ligne par phrase : `[début - fin] texte`. */
export function formatTranscript(words: Word[], loud: number[] = []): string {
  const lines: string[] = [];
  let current: Word[] = [];
  words.forEach((w, i) => {
    current.push(w);
    if (closesSentence(words, i) || current.length >= 25) {
      const start = current[0]!.start;
      const end = current[current.length - 1]!.end;
      const mark = loud.some((s) => s >= Math.floor(start) && s <= end) ? " (SON FORT)" : "";
      lines.push(`[${start.toFixed(1)} - ${end.toFixed(1)}]${mark} ${current.map((x) => x.word).join(" ")}`);
      current = [];
    }
  });
  return lines.join("\n");
}
