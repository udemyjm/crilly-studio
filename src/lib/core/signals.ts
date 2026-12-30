import { LEVEL_STEP, type Word } from "./types";

/** Niveau en dBFS d'un bloc d'échantillons (-90 pour le silence numérique). */
export function levelDb(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! * samples[i]!;
  const rms = Math.sqrt(sum / Math.max(1, to - from));
  return rms > 0 ? Math.max(-90, 20 * Math.log10(rms)) : -90;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? -90;
}

/** Seuil de silence adapté au bruit de fond de la piste. */
export function silenceThreshold(levels: number[]): number {
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = percentile(sorted, 10);
  const speech = percentile(sorted, 70);
  return Math.min(-28, Math.max(-55, floor + (speech - floor) * 0.3));
}

export function silences(levels: number[], minDuration = 0.4): [number, number][] {
  // Piste entièrement muette (son non capté) : tout couper ne laisserait rien du clip.
  if (levels.every((level) => level < -60)) return [];
  const threshold = silenceThreshold(levels);
  const found: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= levels.length; i++) {
    const quiet = i < levels.length && levels[i]! < threshold;
    if (quiet && start < 0) start = i;
    else if (!quiet && start >= 0) {
      if ((i - start) * LEVEL_STEP >= minDuration - 1e-9) found.push([start * LEVEL_STEP, i * LEVEL_STEP]);
      start = -1;
    }
  }
  return found;
}

/** Secondes nettement plus fortes que le reste (cris, rires, action). */
export function loudSeconds(levels: number[], limit = 40): number[] {
  const perSecond: number[] = [];
  const size = Math.round(1 / LEVEL_STEP);
  for (let i = 0; i + size <= levels.length; i += size) {
    perSecond.push(levels.slice(i, i + size).reduce((a, b) => a + b, 0) / size);
  }
  if (perSecond.length < 10) return [];
  const sorted = [...perSecond].sort((a, b) => a - b);
  const threshold = Math.max(percentile(sorted, 92), percentile(sorted, 50) + 6);
  return perSecond
    .map((value, second) => ({ value, second }))
    .filter((s) => s.value >= threshold)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
    .map((s) => s.second)
    .sort((a, b) => a - b);
}

/** Débit de parole en mots par seconde sur une plage. */
export function speechRate(words: Word[], start: number, end: number): number {
  const count = words.filter((w) => w.start >= start && w.end <= end).length;
  return end > start ? count / (end - start) : 0;
}
