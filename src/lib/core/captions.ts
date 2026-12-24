import { OUT_H, type CaptionPosition, type Word } from "./types";

export function groupWords(words: Word[], maxWords: number, maxChars = 18): Word[][] {
  const groups: Word[][] = [];
  const limit = maxChars * (maxWords > 4 ? 2 : 1);
  for (const w of words) {
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];
    if (
      !group ||
      !previous ||
      group.length >= maxWords ||
      w.start - previous.end > 0.6 ||
      /[.?!…]$/.test(previous.word) ||
      group.reduce((n, x) => n + x.word.length + 1, 0) + w.word.length > limit
    ) {
      groups.push([w]);
    } else group.push(w);
  }
  return groups;
}

export type CaptionGroup = { start: number; end: number; words: Word[] };

export function captionGroups(words: Word[], maxWords: number): CaptionGroup[] {
  const groups = groupWords(words, maxWords);
  return groups.map((group, i) => {
    const next = groups[i + 1]?.[0]?.start ?? Number.POSITIVE_INFINITY;
    return { words: group, start: group[0]!.start, end: Math.min(group[group.length - 1]!.end + 0.2, next) };
  });
}

/** Mot à mettre en couleur : nombre ou mot long et porteur de sens. */
export function isKeyword(word: string): boolean {
  const bare = word.replace(/[^\p{L}\p{N}]/gu, "");
  return /\p{N}/u.test(bare) || bare.length >= 8 || /!$/.test(word);
}

const POSITIONS = { top: 360, middle: 960, bottom: 1340 } as const;

/** Centre vertical des sous-titres. En automatique : bas, sauf si le visage s'y trouve. */
export function captionY(position: CaptionPosition, face: [number, number] | null): number {
  if (position !== "auto") return POSITIONS[position];
  if (!face) return POSITIONS.bottom;
  const free = (y: number) => face[1] * OUT_H < y - 150 || face[0] * OUT_H > y + 150;
  return [POSITIONS.bottom, 1500, POSITIONS.top].find(free) ?? POSITIONS.bottom;
}

function srtTime(seconds: number): string {
  const total = Math.round(Math.max(0, seconds) * 1000);
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  const s = Math.floor(total / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)},${pad(total % 1000, 3)}`;
}

export function buildSrt(words: Word[]): string {
  const groups = groupWords(words, 8, 21);
  return groups
    .map((group, i) => {
      const next = groups[i + 1]?.[0]?.start ?? Number.POSITIVE_INFINITY;
      const end = Math.min(group[group.length - 1]!.end + 0.1, next);
      return `${i + 1}\n${srtTime(group[0]!.start)} --> ${srtTime(end)}\n${group.map((w) => w.word).join(" ")}\n`;
    })
    .join("\n");
}
