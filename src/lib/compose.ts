// Ce qu'il faut pour afficher ou exporter un clip : partagé par l'aperçu et la génération.
import { run } from "@/engine/client";
import type { Framing, RenderInput } from "@/engine/protocol";
import { silences } from "./core/signals";
import { isHesitation, keptSegments, outputWords, type Segment } from "./core/timeline";
import type { ClipSettings, Rect, Word } from "./core/types";
import { cachedStep, type ClipRow } from "./data";

/** Vidéo du projet et sa transcription. */
export type ClipSource = { file: Blob; key: string; words: Word[]; levels: number[]; approximate: boolean; recorded?: boolean };

/** Début et fin du clip, bornés. */
export function clipRange(clip: { start_s: number; end_s: number }) {
  return { start: Math.max(0, clip.start_s), end: Math.max(0.1, clip.end_s) };
}

export function timeline(source: ClipSource, start: number, end: number, settings: ClipSettings) {
  const segments: Segment[] = keptSegments({
    start,
    end,
    // Passage enregistré : temps des mots estimés, on coupe les silences entendus mais jamais un mot « euh » à l'aveugle.
    words: source.recorded ? source.words.filter((w) => !isHesitation(w.word)) : source.words,
    removed: settings.removed,
    silences: silences(source.levels),
    trimSilences: settings.trimSilences,
  });
  return { segments, words: outputWords(source.words, segments, settings.removed, settings.edits) };
}

const FRAMING_MARGIN = 3;

type FramingJob = { promise: Promise<Framing>; listeners: Set<(v: number) => void> };
const inflight = new Map<string, FramingJob>();

/** L'attente s'annule, pas le calcul : il sert aussi à la préparation en arrière-plan. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException("Annulé", "AbortError"));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject);
  });
}

/** Analyse de cadrage, avec une marge pour ajuster les coupes sans tout recalculer. */
export function framingFor(
  projectId: string,
  source: ClipSource,
  start: number,
  end: number,
  progress?: (v: number) => void,
  signal?: AbortSignal,
  /** Mode gaming : zone où chercher aussi les petits visages. */
  facecam?: Rect | null,
): { key: string; promise: Promise<Framing> } {
  const from = Math.max(0, Math.floor((start - FRAMING_MARGIN) / 5) * 5);
  const to = Math.ceil((end + FRAMING_MARGIN) / 5) * 5;
  const zone = facecam ? `:cam:${[facecam.x, facecam.y, facecam.w, facecam.h].map((v) => v.toFixed(2)).join(",")}` : "";
  const key = `framing:${source.key}:${from}:${to}${zone}`;
  const id = `${projectId}:${key}`;
  let job = inflight.get(id);
  if (!job) {
    const listeners = new Set<(v: number) => void>();
    const promise = cachedStep(projectId, key, () =>
      run("framing", { file: source.file, start: from, end: to, facecam }, { progress: (v) => listeners.forEach((l) => l(v)) }),
    ).finally(() => inflight.delete(id));
    job = { promise, listeners };
    inflight.set(id, job);
  }
  if (progress) job.listeners.add(progress);
  return { key, promise: abortable(job.promise, signal) };
}

export function renderInput(
  source: ClipSource,
  framing: Framing,
  clip: ClipRow,
  settings: ClipSettings,
): RenderInput {
  const { start, end } = clipRange(clip);
  const { segments, words } = timeline(source, start, end, settings);
  return {
    file: source.file,
    segments,
    words,
    framing,
    mode: settings.mode,
    facecam: settings.facecam,
    overrides: settings.shots,
    style: settings.style,
    position: settings.position,
    size: settings.size,
    hook: settings.hookTitle ? clip.title : null,
    light: settings.light,
    blur: settings.blur,
  };
}

/** Produit le MP4 d'un clip. */
export async function generateClip(
  source: ClipSource,
  clip: ClipRow,
  settings: ClipSettings,
  progress: (label: string, v: number) => void,
  signal: AbortSignal,
) {
  if (settings.mode === "gaming" && !settings.facecam) {
    throw new Error("Trace d'abord la zone facecam (mode gaming).");
  }
  const { start, end } = clipRange(clip);
  const framing = await framingFor(clip.project_id, source, start, end, (v) => progress("Analyse du cadrage", 0.3 * v), signal,
    settings.mode === "gaming" ? settings.facecam : null).promise;
  return run("render", renderInput(source, framing, clip, settings), {
    signal,
    progress: (v) => progress("Encodage", 0.3 + 0.7 * v),
  });
}

const stable = (value: unknown): string =>
  value && typeof value === "object" && !Array.isArray(value)
    ? `{${Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}:${stable(v)}`)
        .join(",")}}`
    : JSON.stringify(value);

/** Change dès qu'un réglage qui modifie la vidéo change. */
export const signature = (clip: ClipRow, settings: ClipSettings) => stable([clip.start_s, clip.end_s, clip.title, settings]);
