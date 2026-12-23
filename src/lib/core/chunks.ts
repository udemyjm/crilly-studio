/** Découpe progressive d'une longue piste : on ferme une tranche au premier silence après 18 min. */
export const CHUNK_SOFT = 18 * 60;
export const CHUNK_HARD = 20 * 60;

export function shouldCloseChunk(elapsed: number, recentLevels: number[], threshold = -40): boolean {
  if (elapsed >= CHUNK_HARD) return true;
  return elapsed >= CHUNK_SOFT && recentLevels.length >= 4 && recentLevels.slice(-4).every((l) => l < threshold);
}
