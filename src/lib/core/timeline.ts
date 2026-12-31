import { FPS, type Word } from "./types";

/** Passages de la source conservés dans la vidéo finale, en secondes, triés. */
export type Segment = { start: number; end: number };

const HESITATIONS = new Set(["euh", "heu", "heuu", "euhh", "hum", "hmm", "um", "uh", "uhm", "erm"]);
export const isHesitation = (word: string) =>
  HESITATIONS.has(word.toLowerCase().replace(/[^\p{L}]/gu, ""));

type Cut = [number, number];
const snap = (t: number) => Math.round(t * FPS) / FPS;

function subtract(range: Cut, blocks: Cut[]): Cut[] {
  let pieces: Cut[] = [range];
  for (const [a, b] of blocks) {
    pieces = pieces.flatMap(([x, y]): Cut[] =>
      b <= x || a >= y ? [[x, y]] : ([[x, a], [b, y]] as Cut[]).filter(([p, q]) => q - p > 0),
    );
  }
  return pieces;
}

export type TimelineInput = {
  start: number;
  end: number;
  words: Word[];
  /** Indices des mots retirés à la main. */
  removed: number[];
  silences: [number, number][];
  trimSilences: boolean;
};

/**
 * Construit les passages conservés. Les silences et hésitations ne sont coupés que
 * hors des mots ; un mot retiré à la main coupe la vidéo sur sa durée.
 */
export function keptSegments(input: TimelineInput): Segment[] {
  const { start, end, words, silences } = input;
  const removed = new Set(input.removed);
  const cuts: Cut[] = [];

  words.forEach((w, i) => {
    if (w.end <= start || w.start >= end) return;
    const hesitation = input.trimSilences && isHesitation(w.word);
    if (!removed.has(i) && !hesitation) return;
    // Jusqu'aux mots voisins conservés, sans les entamer.
    const previous = words[i - 1];
    const next = words[i + 1];
    cuts.push([
      Math.max(previous && !removed.has(i - 1) ? previous.end : 0, w.start - 0.04),
      Math.min(next && !removed.has(i + 1) ? next.start : Number.POSITIVE_INFINITY, w.end + 0.04),
    ]);
  });

  if (input.trimSilences) {
    const protectedRanges = words
      .filter((w, i) => !removed.has(i) && !isHesitation(w.word) && w.end > start && w.start < end)
      .map((w): Cut => [w.start - 0.08, w.end + 0.1]);
    for (const [a, b] of silences) {
      const inner: Cut = [Math.max(a + 0.12, start), Math.min(b - 0.12, end)];
      if (inner[1] - inner[0] < 0.2) continue;
      cuts.push(...subtract(inner, protectedRanges).filter(([x, y]) => y - x >= 0.2));
    }
  }

  const segments: Segment[] = [];
  let cursor = snap(start);
  for (const [a, b] of cuts.sort((x, y) => x[0] - y[0])) {
    const from = snap(Math.max(a, start));
    const to = snap(Math.min(b, end));
    if (to <= from) continue;
    if (from - cursor > 0.04) segments.push({ start: cursor, end: from });
    cursor = Math.max(cursor, to);
  }
  const last = snap(end);
  if (last - cursor > 0.04) segments.push({ start: cursor, end: last });
  return segments;
}

/**
 * Cadence d'export : celle de la source (moitié au-delà de 31 i/s). En imposer une autre répète
 * ou saute des images à intervalles réguliers, ce qui se voit comme une saccade.
 */
export function outputRate(sourceRate: number): number {
  const rate = sourceRate > 31 ? sourceRate / 2 : sourceRate;
  if (!(rate >= 20)) return FPS;
  const usual = [24000 / 1001, 24, 25, 30000 / 1001, 30].find((r) => Math.abs(r - rate) < 0.015);
  return usual ?? Math.min(rate, FPS);
}

export const outputDuration = (segments: Segment[]) => segments.reduce((sum, s) => sum + s.end - s.start, 0);

export function toSourceTime(segments: Segment[], t: number): number {
  let elapsed = 0;
  for (const s of segments) {
    const length = s.end - s.start;
    if (t < elapsed + length) return s.start + (t - elapsed);
    elapsed += length;
  }
  return segments[segments.length - 1]?.end ?? 0;
}

export function toOutputTime(segments: Segment[], t: number): number {
  let elapsed = 0;
  for (const s of segments) {
    if (t <= s.end) return elapsed + Math.max(0, t - s.start);
    elapsed += s.end - s.start;
  }
  return elapsed;
}

/** Mots visibles de l'extrait, corrigés et replacés sur la durée de sortie. */
export function outputWords(
  words: Word[],
  segments: Segment[],
  removed: number[],
  edits: Record<string, string>,
): Word[] {
  const skip = new Set(removed);
  return words.flatMap((w, i) => {
    const middle = (w.start + w.end) / 2;
    if (skip.has(i) || !segments.some((s) => middle >= s.start && middle <= s.end)) return [];
    const text = (edits[i] ?? w.word).trim();
    if (!text) return [];
    return [{ word: text, start: toOutputTime(segments, w.start), end: toOutputTime(segments, w.end) }];
  });
}
