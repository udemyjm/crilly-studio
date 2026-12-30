// Analyse d'une vidéo : une requête par étape, chaque résultat mémorisé pour reprendre après une erreur.
import { run } from "@/engine/client";
import type { RateReply, ScoutReply, TranscribeReply } from "./api";
import { post, StepError } from "./api";
import { AUTO_MAX, formatTranscript, fitToWords, keepBest, overlap, selectClips, weightedScore } from "./core/selection";
import { mapLimit } from "./core/parallel";
import { loudSeconds, speechRate } from "./core/signals";
import { clipLength, type Candidate, type ProjectOptions, type Word } from "./core/types";
import { cachedStep, check, loadTranscript, saveStep, userId, type Project } from "./data";
import { browserClient } from "./supabase/client";

export type Progress = (label: string, value: number) => void;

const MARGIN = 6;
const BATCH = 4;
const WINDOW = 900;
/** Requêtes Gemini simultanées : au-delà, le quota gratuit par minute répond 429. */
const PARALLEL = 3;

/** Une étape occupe une portion de la barre, pour qu'elle n'avance que dans un sens. */
const BUSY = "Gemini saturé : nouvel essai automatique";

const span = (progress: Progress, from: number, to: number): Progress => (label, value) => progress(label, from + (to - from) * value);

async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

/** Transcrit une vidéo, tranche par tranche. `key` distingue la source dans le cache. */
export async function transcribeFile(
  projectId: string,
  key: string,
  file: Blob,
  language: string,
  progress: Progress,
  signal: AbortSignal,
): Promise<{ words: Word[]; levels: number[]; approximate: boolean; model: string }> {
  return cachedStep(projectId, `${key}:transcript`, async () => {
    progress("Lecture de l'audio", 0);
    const { chunks, levels } = await run("audio", { file }, { signal, progress: (v) => progress("Lecture de l'audio", 0.2 * v) });
    const uid = await userId();
    const words: Word[] = [];
    let approximate = false;
    let model = "";
    let done = 0;
    progress("Transcription", 0.2);
    const parts = await mapLimit(chunks, PARALLEL, async (chunk, i) => {
      const part = await cachedStep(projectId, `${key}:chunk:${i}`, async () => {
        const path = `${uid}/${projectId}/${key}-${i}.ogg`;
        const upload = await browserClient().storage.from("audio").upload(path, chunk.blob, { contentType: "audio/ogg", upsert: true });
        check("Envoi de l'audio", upload);
        return post<TranscribeReply>("/api/transcribe", { path, language }, signal, () => progress(BUSY, 0.2 + (0.8 * done) / chunks.length));
      });
      progress("Transcription", 0.2 + (0.8 * ++done) / chunks.length);
      return part;
    });
    parts.forEach((part, i) => {
      const chunk = chunks[i]!;
      approximate ||= part.approximate;
      model = part.model;
      for (const w of part.words) {
        if (w.start > chunk.duration + 1) continue;
        words.push({
          word: w.word,
          start: Math.round((w.start + chunk.offset) * 1000) / 1000,
          end: Math.round((Math.min(w.end, chunk.duration) + chunk.offset) * 1000) / 1000,
        });
      }
    });
    words.sort((a, b) => a.start - b.start);
    if (!words.length) {
      throw new StepError({ step: "Transcription", cause: "Aucune parole détectée.", action: "Choisis une vidéo parlée." });
    }
    return { words, levels, approximate, model };
  });
}

async function saveTranscript(projectId: string, language: string, t: { words: Word[]; model: string; approximate: boolean }) {
  check(
    "Transcription",
    await browserClient()
      .from("transcripts")
      .upsert(
        { project_id: projectId, language, model: t.model, words: t.words, approximate: t.approximate },
        { onConflict: "project_id" },
      ),
  );
}

async function insertClips(projectId: string, clips: Candidate[]) {
  const db = browserClient();
  check("Enregistrement", await db.from("clips").delete().eq("project_id", projectId));
  check(
    "Enregistrement",
    await db.from("clips").insert(
      clips.map((c, position) => ({
        project_id: projectId,
        position,
        start_s: c.start,
        end_s: c.end,
        title: c.title,
        description: c.description,
        reason: c.reason,
        score: Math.max(0, Math.min(100, Math.round(c.score))),
      })),
    ),
  );
}

/** Passe 2 : chaque candidat est écouté, regardé et noté. */
async function rate(
  projectId: string,
  file: Blob,
  candidates: Candidate[],
  words: Word[],
  options: ProjectOptions,
  progress: Progress,
  signal: AbortSignal,
): Promise<Candidate[]> {
  const length = clipLength(options);
  // Des extraits longs pèsent plus lourd : moins par requête pour rester sous la limite de Vercel.
  const size = length.max > 90 ? 2 : BATCH;
  const starts = Array.from({ length: Math.ceil(candidates.length / size) }, (_, i) => i * size);
  let done = 0;
  progress("Écoute et notation", 0);
  const replies = await mapLimit(starts, PARALLEL, async (at) => {
    const reply = await cachedStep(projectId, `rate:${size}:${at}`, async () => {
      const payload = [];
      for (const [i, c] of candidates.slice(at, at + size).entries()) {
        const from = Math.max(0, c.start - MARGIN);
        const times = Array.from({ length: 6 }, (_, k) => c.start + 0.5 + (k * (c.end - c.start - 1)) / 5);
        const excerpt = await run("excerpt", { file, start: from, end: c.end + MARGIN, times }, { signal });
        const inside = words.filter((w) => w.start >= from && w.start <= c.end + MARGIN);
        payload.push({
          number: at + i + 1,
          from,
          start: c.start,
          end: c.end,
          transcript: `(débit : ${speechRate(words, c.start, c.end).toFixed(1)} mots/s)\n${formatTranscript(inside)}`,
          audio: excerpt.audio ? await base64(excerpt.audio) : null,
          frames: await Promise.all(excerpt.frames.map(base64)),
        });
      }
      return post<RateReply>("/api/rate", { content: options.content, length, candidates: payload }, signal, () =>
        progress(BUSY, Math.min(1, (done * size) / candidates.length)),
      );
    });
    progress("Écoute et notation", Math.min(1, (++done * size) / candidates.length));
    return reply;
  });
  const rated: Candidate[] = [];
  for (const reply of replies) {
    for (const r of reply.ratings) {
      const original = candidates[r.candidate - 1];
      if (!original) continue;
      // Des temps hors de l'extrait écouté seraient inventés.
      const heard = r.start >= original.start - MARGIN - 1 && r.end <= original.end + MARGIN + 1 && r.start < r.end;
      rated.push({
        title: r.title,
        reason: r.reason,
        description: r.description,
        score: weightedScore(r),
        start: heard ? r.start : original.start,
        end: heard ? r.end : original.end,
      });
    }
  }
  return rated;
}

export async function analyzeFile(project: Project, file: Blob, progress: Progress, signal: AbortSignal): Promise<string> {
  const options = project.options as unknown as ProjectOptions;
  const transcript = await transcribeFile(project.id, "source", file, options.language, span(progress, 0, 0.5), signal);
  await saveTranscript(project.id, options.language, transcript);
  const { words, levels } = transcript;

  progress("Repérage des moments", 0.55);
  const length = clipLength(options);
  // Sans nombre imposé, on examine d'autant plus d'extraits que la vidéo est longue.
  const room = Math.ceil((words[words.length - 1]!.end - words[0]!.start) / (length.min + length.max));
  const wanted = Math.min(24, options.count ? options.count * 3 : Math.max(4, room));
  const limit = options.count || AUTO_MAX;
  const avoid = await avoided(project.id);
  const scout = await cachedStep(project.id, "scout", () =>
    post<ScoutReply>(
      "/api/scout",
      { content: options.content, length, avoid, count: wanted, transcript: formatTranscript(words, loudSeconds(levels)) },
      signal,
      () => progress(BUSY, 0.55),
    ),
  );
  const candidates = selectClips(others(scout.candidates, avoid), words, wanted, length);
  if (!candidates.length) {
    throw new StepError({
      step: "Repérage",
      cause: "Aucun extrait exploitable proposé.",
      action: "Vérifie que la vidéo dure plus de 20 secondes et contient de la parole, puis réessaie.",
    });
  }

  let note = transcript.approximate ? "Transcription de repli : horodatage moins précis. " : "";
  let clips: Candidate[];
  try {
    const rated = await rate(project.id, file, candidates, words, options, span(progress, 0.65, 0.98), signal);
    clips = selectClips(rated, words, limit, length);
    // Le modèle peut oublier des candidats : on complète avec ceux de la première passe.
    for (const c of candidates) {
      if (clips.length >= (options.count || 3)) break;
      if (clips.every((k) => overlap(c, k) < 0.35)) clips.push({ ...c, score: Math.min(c.score, 40) });
    }
    clips = keepBest(clips.sort((a, b) => b.score - a.score), options.count, 60);
  } catch (error) {
    if (signal.aborted) throw error;
    clips = keepBest(candidates, options.count, 70);
    note += `Notation à l'écoute impossible, scores issus du texte seul : ${error instanceof Error ? error.message : error}`;
  }
  await insertClips(project.id, clips);
  progress("Terminé", 1);
  return note;
}

/** Extraits déjà proposés et refusés, pour en chercher d'autres. */
type Range = { start: number; end: number };
const avoided = (projectId: string) => cachedStep(projectId, "avoid", async () => [] as Range[]);

/** Écarte ce qui reprend un extrait refusé, sauf s'il ne reste rien d'autre. */
function others<T extends Range>(candidates: T[], avoid: Range[]): T[] {
  const fresh = candidates.filter((c) => avoid.every((a) => overlap(c, a) < 0.5));
  return fresh.length ? fresh : candidates;
}

/** Avant une nouvelle sélection : retient les clips refusés et oublie les réponses gardées. */
export async function forgetSelection(projectId: string, clips: { start_s: number; end_s: number }[]) {
  const before = await avoided(projectId);
  await saveStep(projectId, "avoid", [...before, ...clips.map((c) => ({ start: c.start_s, end: c.end_s }))].slice(-100));
  check(
    "Nouveaux clips",
    await browserClient().from("jobs").delete().eq("project_id", projectId).or("step.eq.scout,step.like.rate:*,step.like.youtube:*"),
  );
}

/** Lien seul : Gemini regarde la vidéo par fenêtres de 15 minutes. */
export async function analyzeYouTube(project: Project, duration: number, progress: Progress, signal: AbortSignal): Promise<string> {
  const options = project.options as unknown as ProjectOptions;
  const windows = Math.max(1, Math.ceil(duration / WINDOW));
  const perWindow = options.count ? Math.min(15, Math.max(2, Math.ceil((options.count * 2) / windows))) : 8;
  const length = clipLength(options);
  const starts = Array.from({ length: windows }, (_, i) => i * WINDOW).filter((from) => Math.floor(duration) - from >= 20);
  const avoid = await avoided(project.id);
  let done = 0;
  progress("Visionnage de la vidéo", 0);
  const replies = await mapLimit(starts, PARALLEL, async (from, i) => {
    const to = Math.floor(Math.min(duration, from + WINDOW));
    const reply = await cachedStep(project.id, `youtube:${i}`, () =>
      post<ScoutReply>("/api/youtube", { url: project.source_url, from, to, count: perWindow, content: options.content, length, avoid }, signal, () =>
        progress(BUSY, done / starts.length),
      ),
    );
    progress("Visionnage de la vidéo", ++done / starts.length);
    return reply;
  });
  const found = selectClips(others(replies.flatMap((r) => r.candidates), avoid), null, options.count || AUTO_MAX, length);
  const clips = keepBest(found, options.count, 65);
  if (!clips.length) {
    throw new StepError({ step: "Analyse de la vidéo", cause: "Aucun extrait trouvé.", action: "Vérifie que la vidéo est publique." });
  }
  await insertClips(project.id, clips);
  progress("Terminé", 1);
  return "Temps estimés depuis la vidéo : ils seront calés sur les mots dès que le fichier sera déposé.";
}

/** Fichier déposé après une analyse par lien : transcription puis recalage des coupes. */
export async function attachFile(project: Project, file: Blob, progress: Progress, signal: AbortSignal) {
  const options = project.options as unknown as ProjectOptions;
  if (await loadTranscript(project.id)) return;
  const transcript = await transcribeFile(project.id, "source", file, options.language ?? "auto", progress, signal);
  await saveTranscript(project.id, options.language, transcript);
  const db = browserClient();
  const clips = check("Recalage", await db.from("clips").select("*").eq("project_id", project.id)) ?? [];
  for (const clip of clips) {
    const fitted = fitToWords(
      { start: clip.start_s, end: clip.end_s, score: clip.score ?? 0, title: clip.title, reason: "", description: "" },
      transcript.words,
      clipLength(options),
    );
    if (fitted) check("Recalage", await db.from("clips").update({ start_s: fitted.start, end_s: fitted.end }).eq("id", clip.id));
  }
}
