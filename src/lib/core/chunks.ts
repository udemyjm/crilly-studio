/** Découpe progressive d'une longue piste : on ferme une tranche au premier silence après 8 min, pour les transcrire en parallèle. */
export const CHUNK_SOFT = 8 * 60;
export const CHUNK_HARD = 10 * 60;

export function shouldCloseChunk(elapsed: number, recentLevels: number[], threshold = -40): boolean {
  if (elapsed >= CHUNK_HARD) return true;
  return elapsed >= CHUNK_SOFT && recentLevels.length >= 4 && recentLevels.slice(-4).every((l) => l < threshold);
}
