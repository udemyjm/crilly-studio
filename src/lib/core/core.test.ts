import { describe, expect, it } from "vitest";
import { buildSrt, captionGroups, captionY } from "./captions";
import { shouldCloseChunk } from "./chunks";
import { buildShots, cover, layoutAt, suggestFacecam, type Face } from "./framing";
import { integratedLoudness, limit, normalizeLoudness } from "./loudness";
import { mapLimit } from "./parallel";
import { fitToWords, keepBest, selectClips, weightedScore } from "./selection";
import { loudSeconds, silences } from "./signals";
import { keptSegments, outputDuration, outputWords, toOutputTime, toSourceTime, outputRate } from "./timeline";
import { clipLength, MAX_CLIP, MIN_CLIP, type Word } from "./types";

/** Phrases de 10 mots d'une demi-seconde, séparées par une courte pause. */
const words: Word[] = Array.from({ length: 300 }, (_, i) => {
  const start = i * 0.5 + Math.floor(i / 10) * 0.3;
  return { word: i % 10 === 9 ? `mot${i}.` : `mot${i}`, start, end: start + 0.4 };
});
const candidate = (start: number, end: number, score = 50) => ({ start, end, score, title: "t", reason: "r", description: "d" });

describe("sélection", () => {
  it("cale sur des phrases entières sans couper de mot", () => {
    const clip = fitToWords(candidate(12.3, 41.1), words)!;
    expect(clip.end - clip.start).toBeGreaterThanOrEqual(MIN_CLIP);
    expect(clip.end - clip.start).toBeLessThanOrEqual(MAX_CLIP);
    for (const w of words) {
      expect(clip.start > w.start + 0.001 && clip.start < w.end - 0.001).toBe(false);
      expect(clip.end > w.start + 0.001 && clip.end < w.end - 0.001).toBe(false);
    }
    const last = words.filter((w) => w.end <= clip.end).pop()!;
    expect(last.word.endsWith(".")).toBe(true);
  });
  it("étend un extrait trop court et raccourcit un extrait trop long", () => {
    for (const c of [candidate(10, 14), candidate(5, 140)]) {
      const clip = fitToWords(c, words)!;
      expect(clip.end - clip.start).toBeGreaterThanOrEqual(MIN_CLIP);
      expect(clip.end - clip.start).toBeLessThanOrEqual(MAX_CLIP);
    }
  });
  it("rejette les temps inventés et les chevauchements", () => {
    expect(fitToWords(candidate(9000, 9030), words)).toBeNull();
    const kept = selectClips([candidate(10, 40, 90), candidate(12, 42, 80), candidate(80, 110, 70)], words, 5);
    expect(kept.map((c) => c.score)).toEqual([90, 70]);
  });
  it("respecte la durée demandée, avec ou sans transcription", () => {
    for (const length of [{ min: 10, max: 20 }, { min: 60, max: 90 }]) {
      for (const clip of [fitToWords(candidate(20, 55), words, length)!, selectClips([candidate(20, 55)], null, 1, length)[0]!]) {
        expect(clip.end - clip.start).toBeGreaterThanOrEqual(length.min - 1);
        expect(clip.end - clip.start).toBeLessThanOrEqual(length.max);
      }
    }
    expect(clipLength({ minClip: 2, maxClip: 999 })).toEqual({ min: 10, max: 180 });
    expect(clipLength({ minClip: 60, maxClip: 30 })).toEqual({ min: 60, max: 65 });
  });
  it("limite le parallélisme et garde l'ordre", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([30, 10, 20, 5, 1], 2, async (ms) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, ms));
      running--;
      return ms;
    });
    expect(out).toEqual([30, 10, 20, 5, 1]);
    expect(peak).toBe(2);
  });
  it("choisit seul le nombre de clips selon leur qualité", () => {
    const list = [90, 75, 50, 45, 20].map((score) => ({ score }));
    expect(keepBest(list, 0, 60).map((c) => c.score)).toEqual([90, 75, 50]);
    expect(keepBest([{ score: 90 }, ...Array(20).fill({ score: 80 })], 0, 60)).toHaveLength(15);
    expect(keepBest(list, 4, 60)).toHaveLength(4);
  });
  it("pondère les notes", () => {
    expect(weightedScore({ hook: 100, payoff: 0, autonomy: 0, energy: 0 })).toBe(35);
  });
});

describe("signaux", () => {
  const levels = [...Array(100).fill(-20), ...Array(10).fill(-70), ...Array(100).fill(-20), ...Array(20).fill(-5)];
  it("repère silences et pics", () => {
    const [first] = silences(levels);
    expect(first![0]).toBeCloseTo(10);
    expect(first![1]).toBeCloseTo(11);
    expect(loudSeconds(levels)).toEqual([21, 22]);
  });
  it("ferme les tranches sur un silence", () => {
    expect(shouldCloseChunk(300, [-60, -60, -60, -60])).toBe(false);
    expect(shouldCloseChunk(500, [-20, -60, -60, -60])).toBe(false);
    expect(shouldCloseChunk(500, [-60, -60, -60, -60])).toBe(true);
    expect(shouldCloseChunk(600, [-10])).toBe(true);
  });
});

describe("montage", () => {
  const list: Word[] = [
    { word: "salut", start: 0.2, end: 0.6 },
    { word: "euh", start: 0.8, end: 1.0 },
    { word: "voici", start: 3.0, end: 3.4 },
    { word: "tout", start: 3.5, end: 3.9 },
  ];
  const base = { start: 0, end: 4, words: list, removed: [], silences: [[1.1, 2.9]] as [number, number][] };

  it("retire silences et hésitations sans entamer les mots gardés", () => {
    const segments = keptSegments({ ...base, trimSilences: true });
    expect(outputDuration(segments)).toBeLessThan(3);
    for (const w of [list[0]!, list[2]!, list[3]!]) {
      expect(segments.some((s) => s.start <= w.start && s.end >= w.end)).toBe(true);
    }
    expect(segments.some((s) => s.start < 0.9 && s.end > 0.9)).toBe(false);
  });
  it("supprimer un mot coupe la vidéo, le corriger change le texte", () => {
    const segments = keptSegments({ ...base, removed: [2], trimSilences: false });
    expect(outputDuration(segments)).toBeLessThan(4);
    const out = outputWords(list, segments, [2], { "3": "tous" });
    expect(out.map((w) => w.word)).toEqual(["salut", "euh", "tous"]);
  });
  it("convertit les temps dans les deux sens", () => {
    const segments = [{ start: 10, end: 12 }, { start: 20, end: 23 }];
    expect(toSourceTime(segments, 3)).toBe(21);
    expect(toOutputTime(segments, 21)).toBe(3);
  });
});

describe("cadrage", () => {
  const face = (x: number, size = 0.12): Face => ({ x: x - size / 2, y: 0.3, w: size, h: size * 1.6, score: 0.9 });
  const samples = Array.from({ length: 40 }, (_, i) => ({
    t: i / 4,
    faces: [face(i < 20 ? 0.25 : 0.75)],
    change: i === 20 ? 0.5 : 0.01,
  }));

  it("fait un cadrage par plan et saute au changement de plan", () => {
    const shots = buildShots(samples, 0, 10, 0.32);
    expect(shots).toHaveLength(2);
    expect(shots[0]!.path[10]!.x).toBeCloseTo(0.25, 1);
    expect(shots[1]!.path[0]!.x).toBeCloseTo(0.75, 1);
  });
  it("produit des zones valides dans chaque mode", () => {
    const shots = buildShots(samples, 0, 10, 0.32);
    const facecam = { x: 0.7, y: 0.7, w: 0.25, h: 0.25 };
    for (const mode of ["face", "center", "blur", "split", "gaming"] as const) {
      for (const layer of layoutAt({ t: 2, shots, mode, facecam, overrides: {}, sourceRatio: 16 / 9 })) {
        expect(layer.src.x).toBeGreaterThanOrEqual(0);
        expect(layer.src.x + layer.src.w).toBeLessThanOrEqual(1.0001);
        expect(layer.src.y + layer.src.h).toBeLessThanOrEqual(1.0001);
        expect(layer.dst.y + layer.dst.h).toBeLessThanOrEqual(1920);
      }
    }
  });
  it("applique la correction d'un plan", () => {
    const shots = buildShots(samples, 0, 10, 0.32);
    const [layer] = layoutAt({ t: 2, shots, mode: "face", facecam: null, overrides: { "0": { x: 0.9 } }, sourceRatio: 16 / 9 });
    expect(layer!.src.x + layer!.src.w / 2).toBeGreaterThan(0.7);
  });
  it("garde le format demandé et propose une facecam", () => {
    const r = cover(16 / 9, { x: 0, y: 0, w: 1080, h: 1920 });
    expect((r.w * 16) / (r.h * 9)).toBeCloseTo(1080 / 1920);
    const cam = suggestFacecam(Array(8).fill([face(0.85, 0.07)]), 16 / 9)!;
    expect(cam.x).toBeGreaterThan(0.6);
  });
});

describe("audio", () => {
  const sine = (amplitude: number) =>
    Float32Array.from({ length: 48000 * 3 }, (_, i) => amplitude * Math.sin((2 * Math.PI * 1000 * i) / 48000));

  it("mesure la sonie selon BS.1770 (sinus 1 kHz stéréo à -20 dBFS ≈ -20 LUFS)", () => {
    expect(integratedLoudness([sine(0.1), sine(0.1)], 48000)!).toBeCloseTo(-20, 0);
  });
  it("atteint -14 LUFS sans dépasser le plafond", () => {
    const channels = [sine(0.02), sine(0.02)];
    normalizeLoudness(channels, 48000);
    expect(integratedLoudness(channels, 48000)!).toBeCloseTo(-14, 0);
    const loud = [sine(1.5)];
    limit(loud, 48000);
    expect(Math.max(...loud[0]!.slice(0, 48000))).toBeLessThanOrEqual(0.842);
  });
});

describe("sous-titres", () => {
  it("groupe les mots et évite le visage", () => {
    const groups = captionGroups(words.slice(0, 20), 3);
    expect(groups.every((g) => g.words.length <= 3 && g.end > g.start)).toBe(true);
    expect(captionY("auto", null)).toBe(1340);
    expect(captionY("auto", [0.6, 0.75])).not.toBe(1340);
    expect(buildSrt(words.slice(0, 8))).toContain("00:00:00,000 --> ");
  });
});

describe("suivi du visage dans la facecam", () => {
  it("suit le visage sans sortir de la zone", () => {
    const facecam = { x: 0, y: 0, w: 0.4, h: 0.4 };
    const at = (x: number) => {
      const faces = [{ t: 2, faces: [{ x, y: 0.15, w: 0.06, h: 0.1, score: 1 }] }];
      return layoutAt({ t: 2, shots: [], mode: "gaming", facecam, overrides: {}, sourceRatio: 16 / 9, faces })[0]!.src;
    };
    expect(at(0.3).x).toBeGreaterThan(at(0.02).x);
    for (const src of [at(0.02), at(0.33)]) {
      expect(src.x).toBeGreaterThanOrEqual(0);
      expect(src.x + src.w).toBeLessThanOrEqual(0.48 + 1e-9);
    }
  });
});

it("ne coupe rien sur une piste muette", () => {
  expect(silences(Array(100).fill(-90))).toEqual([]);
});

it("exporte à la cadence de la source", () => {
  expect([25, 50, 60, 30, 0].map(outputRate)).toEqual([25, 25, 30, 30, 30]);
});
