"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { run } from "@/engine/client";
import { takeStart } from "@/lib/autostart";
import { captureRanges, captureSupported, closeShare, openShare, shareOpen } from "@/lib/capture";
import {
  check,
  clipSettings,
  loadCaptures,
  loadOutputs,
  loadTranscript,
  projectOptions,
  saveRender,
  saveStep,
  type CaptureMeta,
  type ClipRow,
  type Project,
  type RenderRow,
} from "@/lib/data";
import { generateClip, signature, type ClipSource } from "@/lib/compose";
import type { ClipSettings } from "@/lib/core/types";
import { loadSource, saveSource } from "@/lib/opfs";
import { analyzeFile, analyzeYouTube, attachFile, transcribeFile } from "@/lib/pipeline";
import { browserClient } from "@/lib/supabase/client";
import { createPlayer, youtubeId, type YouTubePlayer } from "@/lib/youtube";
import Editor from "./Editor";
import YouTubeFrame from "./YouTubeFrame";
import { button, card, ErrorBox, isAbort, primary, ProgressBar, toFailure, type Failure } from "./ui";

type Busy = { label: string; value: number } | null;
type Capture = { source: ClipSource; from: number; to: number };

const covers = (shot: Capture | undefined, clip: ClipRow) =>
  Boolean(shot && clip.start_s >= shot.from - 0.2 && clip.end_s <= shot.to + 0.2);
const mp4Key = (projectId: string, clipId: string) => `${projectId}-mp4-${clipId}`;

export default function Studio({ project }: { project: Project }) {
  const videoId = project.source_url ? youtubeId(project.source_url) : null;
  const options = projectOptions(project);
  const [clips, setClips] = useState<ClipRow[] | null>(null);
  const [renders, setRenders] = useState<RenderRow[]>([]);
  const [full, setFull] = useState<ClipSource | null>(null);
  const [captures, setCaptures] = useState<Record<string, Capture>>({});
  /** Signature des MP4 gardés sur ce PC, par clip. */
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [capturing, setCapturing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [note, setNote] = useState("");
  const abort = useRef<AbortController | null>(null);
  const playerBox = useRef<HTMLDivElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  // La génération dure plusieurs minutes : elle lit ces copies, toujours à jour.
  const latest = useRef({ clips: [] as ClipRow[], full: null as ClipSource | null, captures: {} as Record<string, Capture>, outputs: {} as Record<string, string> });
  /** MP4 que le navigateur n'a pas pu écrire sur le disque. */
  const memory = useRef(new Map<string, Blob>());

  const reload = useCallback(async () => {
    const db = browserClient();
    const list = check("Clips", await db.from("clips").select("*").eq("project_id", project.id).order("position")) ?? [];
    const ids = list.map((c) => c.id);
    const stored = ids.length ? (check("Clips", await db.from("renders").select("*").in("clip_id", ids)) ?? []) : [];
    latest.current.clips = list;
    setClips(list);
    setRenders(stored);
    setSelected((current) => (list.some((c) => c.id === current) ? current : (list[0]?.id ?? null)));
    return list;
  }, [project.id]);

  /** Recharge la vidéo gardée sur le PC et sa transcription. */
  const loadFull = useCallback(async () => {
    const file = await loadSource(`${project.id}-source`);
    const transcript = await loadTranscript(project.id);
    if (!file || !transcript) return;
    const audio = await transcribeFile(project.id, "source", file, options.language, () => {}, new AbortController().signal);
    const source = { file, key: "source", offset: 0, words: transcript.words, levels: audio.levels, approximate: transcript.approximate };
    latest.current.full = source;
    setFull(source);
  }, [project.id, options.language]);

  const addCapture = useCallback(
    async (clipId: string, file: Blob, meta: CaptureMeta, signal: AbortSignal) => {
      const t = await transcribeFile(project.id, meta.key, file, options.language, () => {}, signal);
      const source = { file, key: meta.key, offset: meta.offset, words: t.words, levels: t.levels, approximate: t.approximate };
      latest.current.captures[clipId] = { source, from: meta.offset, to: meta.end };
      setCaptures({ ...latest.current.captures });
    },
    [project.id, options.language],
  );

  /** Captures et MP4 déjà faits et encore présents sur ce PC. */
  const loadLocal = useCallback(async () => {
    for (const [clipId, value] of await loadOutputs(project.id)) {
      if (await loadSource(mp4Key(project.id, clipId))) latest.current.outputs[clipId] = value;
    }
    setOutputs({ ...latest.current.outputs });
    if (!videoId) return;
    for (const [clipId, meta] of await loadCaptures(project.id)) {
      const file = await loadSource(`${project.id}-${meta.key}`);
      if (file) await addCapture(clipId, file, meta, new AbortController().signal);
    }
  }, [project.id, videoId, addCapture]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement initial
    Promise.all([reload(), loadFull(), loadLocal()]).then(
      () => setLoaded(true),
      (error) => setFailure(toFailure("Chargement", error)),
    );
    return () => abort.current?.abort();
  }, [reload, loadFull, loadLocal]);

  useEffect(() => {
    if (!videoId || !playerBox.current) return;
    let cancelled = false;
    createPlayer(playerBox.current, videoId).then(
      (created) => {
        if (cancelled) return created.destroy();
        player.current = created;
        setPlayerReady(true);
      },
      (error) => setFailure(toFailure("Lecteur YouTube", error)),
    );
    return () => {
      cancelled = true;
      player.current?.destroy();
      player.current = null;
    };
  }, [videoId]);

  async function task(step: string, work: (signal: AbortSignal) => Promise<void>) {
    abort.current?.abort();
    const controller = (abort.current = new AbortController());
    setFailure(null);
    setNote("");
    setBusy({ label: step, value: 0 });
    try {
      await work(controller.signal);
    } catch (error) {
      if (!isAbort(error) && !controller.signal.aborted) setFailure(toFailure(step, error));
    } finally {
      setBusy(null);
    }
  }

  const progress = (label: string, value: number) => setBusy({ label, value });

  /** Source du clip : fichier complet, sinon une capture qui couvre ses temps. */
  const sourceOf = (clip: ClipRow) => {
    const { full, captures } = latest.current;
    return full ?? (covers(captures[clip.id], clip) ? captures[clip.id]!.source : null);
  };
  const settingsOf = (clip: ClipRow) => clipSettings(clip, options.mode);
  const isFresh = (clip: ClipRow) => latest.current.outputs[clip.id] === signature(clip, settingsOf(clip));

  async function analyze(signal: AbortSignal) {
    const file = await loadSource(`${project.id}-source`);
    if (file) setNote(await analyzeFile(project, file, progress, signal));
    else if (videoId) {
      // La note sur les temps estimés ne sert plus : l'enregistrement recale tout sur les mots.
      for (let i = 0; i < 100 && !player.current?.getDuration(); i++) await new Promise((r) => setTimeout(r, 100));
      const duration = player.current?.getDuration();
      if (!duration) throw new Error("Le lecteur YouTube ne donne pas la durée : recharge la page.");
      await analyzeYouTube(project, duration, progress, signal);
    } else throw new Error("Dépose à nouveau le fichier ci-dessous.");
    const list = await reload();
    await loadFull();
    return list;
  }

  async function capture(list: ClipRow[], signal: AbortSignal) {
    const wanted = list.filter((c) => !sourceOf(c));
    if (!wanted.length) return;
    if (!player.current || !playerBox.current) throw new Error("Lecteur YouTube non prêt.");
    const transcriptions: Promise<unknown>[] = [];
    const problems: unknown[] = [];
    const escape = (e: KeyboardEvent) => e.key === "Escape" && abort.current?.abort();
    window.addEventListener("keydown", escape);
    setCapturing(true);
    try {
      // Laisser le lecteur prendre toute la fenêtre avant de cadrer la capture.
      await new Promise((r) => setTimeout(r, 300));
      await captureRanges(
        player.current,
        playerBox.current,
        wanted.map((c) => ({ start: c.start_s, end: c.end_s })),
        async (i, shot) => {
          const clip = wanted[i]!;
          const meta = { key: `capture-${clip.id}-${Date.now()}`, offset: shot.offset, end: shot.end };
          await saveSource(`${project.id}-${meta.key}`, shot.blob);
          await saveStep(project.id, `capture:${clip.id}`, meta);
          // La transcription tourne pendant que le clip suivant s'enregistre.
          transcriptions.push(addCapture(clip.id, shot.blob, meta, signal).catch((error) => problems.push(error)));
        },
        (i, v) => progress(`Enregistrement ${i + 1}/${wanted.length}`, (i + v) / wanted.length),
        signal,
      );
    } finally {
      window.removeEventListener("keydown", escape);
      setCapturing(false);
      progress("Transcription des clips", 0.95);
      await Promise.all(transcriptions);
    }
    if (problems.length) throw problems[0];
  }

  /** Produit les MP4, les garde sur le PC puis les copie en ligne sans bloquer le suivant. */
  async function render(list: ClipRow[], signal: AbortSignal) {
    const uploads: Promise<unknown>[] = [];
    let offline = "";
    for (const [i, row] of list.entries()) {
      const clip = latest.current.clips.find((c) => c.id === row.id) ?? row;
      const source = sourceOf(clip);
      if (!source) continue;
      const prefix = list.length > 1 ? `Clip ${i + 1}/${list.length} · ` : "";
      const step = (label: string, v: number) => progress(prefix + label, (i + v) / list.length);
      let settings = settingsOf(clip);
      if (settings.mode === "gaming" && !settings.facecam) {
        step("Recherche de la facecam", 0);
        const facecam = await run("facecam", { file: source.file }, { signal });
        settings = facecam ? { ...settings, facecam } : { ...settings, mode: "center" };
        await update(clip, { settings });
      }
      const result = await generateClip(source, clip, settings, step, signal);
      if (!(await saveSource(mp4Key(project.id, clip.id), result.blob))) memory.current.set(clip.id, result.blob);
      const value = signature(clip, settings);
      await saveStep(project.id, `output:${clip.id}`, { signature: value });
      latest.current.outputs[clip.id] = value;
      setOutputs({ ...latest.current.outputs });
      uploads.push(
        saveRender(clip, result.blob, result.width, result.height, result.duration).catch(
          (error) => (offline = error instanceof Error ? error.message : String(error)),
        ),
      );
    }
    if (uploads.length) progress("Copie en ligne", 0.99);
    await Promise.all(uploads);
    await reload();
    if (offline) setNote(`Clips prêts sur ce PC, mais pas de copie en ligne : ${offline}`);
  }

  /** Tout d'un coup : analyse, enregistrement si lien YouTube, MP4 de chaque clip. */
  const generateAll = () =>
    task("Génération", async (signal) => {
      try {
        let list = latest.current.clips;
        if (!list.length) list = await analyze(signal);
        if (videoId && !latest.current.full && list.some((c) => !isFresh(c) && !sourceOf(c))) {
          if (!shareOpen()) {
            setNote("Analyse terminée. Clique sur « Continuer la génération » pour autoriser l'enregistrement.");
            return;
          }
          await capture(list.filter((c) => !isFresh(c)), signal);
        }
        await render(list.filter((c) => !isFresh(c)), signal);
      } finally {
        closeShare();
      }
    });

  /** Depuis un clic : le partage d'onglet doit être demandé avant toute autre chose. */
  async function start() {
    try {
      if (videoId && !latest.current.full && captureSupported()) await openShare();
    } catch (error) {
      setFailure(toFailure("Partage de l'onglet", error));
      return;
    }
    await generateAll();
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lancement demandé depuis l'accueil
    if (loaded && (!videoId || playerReady) && takeStart(project.id)) void generateAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule fois, au premier chargement complet
  }, [loaded, playerReady]);

  async function localBlob(clipId: string) {
    return memory.current.get(clipId) ?? (await loadSource(mp4Key(project.id, clipId)));
  }

  /** Télécharge le MP4 à jour, en le (re)fabriquant d'abord si le clip a été modifié. */
  const downloadClip = (clip: ClipRow) =>
    task("Téléchargement", async (signal) => {
      if (!isFresh(clip)) {
        if (!sourceOf(clip)) {
          if (!videoId) throw new Error("Redépose le fichier d'origine pour générer ce clip.");
          await openShare();
          await capture([clip], signal);
        }
        await render([clip], signal);
      }
      const blob = await localBlob(clip.id);
      if (!blob) throw new Error("MP4 introuvable sur ce PC : relance la génération.");
      download(blob, clip.title);
    });

  const downloadAll = async (list: ClipRow[]) => {
    for (const clip of list) {
      const blob = await localBlob(clip.id);
      if (blob) download(blob, clip.title);
      // Chrome ignore des téléchargements lancés trop près les uns des autres.
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  const addFile = (file: File) =>
    task("Import du fichier", async (signal) => {
      const info = await run("probe", { file });
      if (project.duration_s && Math.abs(info.duration - project.duration_s) > 5) {
        throw new Error("Ce fichier n'a pas la même durée que la vidéo du projet.");
      }
      if (!(await saveSource(`${project.id}-source`, file))) {
        throw new Error("Le navigateur n'a pas pu garder le fichier : libère de l'espace disque.");
      }
      if (latest.current.clips.length) {
        await attachFile(project, file, progress, signal);
        const list = await reload();
        await loadFull();
        await render(list, signal);
      }
    });

  async function update(clip: ClipRow, patch: { start_s?: number; end_s?: number; settings?: ClipSettings }) {
    const next = { ...clip, ...patch } as ClipRow;
    latest.current.clips = latest.current.clips.map((c) => (c.id === clip.id ? next : c));
    setClips(latest.current.clips);
    const { error } = await browserClient()
      .from("clips")
      .update({ start_s: next.start_s, end_s: next.end_s, settings: next.settings })
      .eq("id", clip.id);
    if (error) setFailure(toFailure("Enregistrement", new Error(error.message)));
  }

  const clip = clips?.find((c) => c.id === selected) ?? null;
  const byScore = [...(clips ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const hasClips = Boolean(clips?.length);
  const needsFile = !full && clips !== null;
  const hasSource = (c: ClipRow) => Boolean(full) || covers(captures[c.id], c);
  const fresh = (c: ClipRow) => outputs[c.id] === signature(c, settingsOf(c));
  const done = byScore.filter(fresh);
  const pending = byScore.filter((c) => !fresh(c));
  // Le lecteur YouTube sert d'aperçu tant qu'il n'y a pas de vidéo pour le clip.
  const showPlayer = Boolean(videoId) && (capturing || !clip || !hasSource(clip));

  return (
    <main className="mx-auto max-w-7xl px-4 py-6">
      <header className="flex flex-wrap items-center gap-3">
        <Link href="/" className="text-sm text-zinc-400 hover:text-zinc-100" onClick={closeShare}>
          ← Projets
        </Link>
        <h1 className="min-w-0 truncate text-xl font-bold">{project.title}</h1>
      </header>

      <div className="mt-4 flex flex-col gap-3">
        {busy && <ProgressBar label={busy.label} value={busy.value} onCancel={() => abort.current?.abort()} />}
        <ErrorBox failure={failure} />
        {note && <p className="text-sm text-zinc-300">{note}</p>}
        {full?.approximate && <p className="text-sm text-amber-300">Horodatage approximatif (modèle de repli) : vérifie les sous-titres.</p>}
      </div>

      {needsFile && (
        <section className={`${card} mt-4 text-sm`}>
          <label className="flex flex-wrap items-center gap-3">
            <span>
              {project.source_type === "youtube"
                ? "Le plus rapide et le plus net : dépose le fichier d'origine (ex. depuis YouTube Studio), les clips sont générés sans enregistrement."
                : "La vidéo n'est pas sur ce navigateur. Redépose-la :"}
            </span>
            <input type="file" accept="video/*,.mkv" disabled={Boolean(busy)} onChange={(e) => e.target.files?.[0] && addFile(e.target.files[0])} />
          </label>
        </section>
      )}

      {clips?.length === 0 && (
        <div className="mt-6">
          <button className={primary} onClick={start} disabled={Boolean(busy) || (Boolean(videoId) && !playerReady)}>
            Générer les clips
          </button>
        </div>
      )}

      <div className={hasClips ? "mt-6 grid gap-6 lg:grid-cols-[18rem_1fr]" : "mt-4"}>
        {hasClips && (
          <aside className="flex flex-col gap-2">
            {pending.length > 0 && (
              <button className={primary} disabled={Boolean(busy) || (Boolean(videoId) && !playerReady)} onClick={start}>
                Continuer la génération ({pending.length})
              </button>
            )}
            {done.length > 0 && (
              <button className={pending.length ? button : primary} onClick={() => downloadAll(done)}>
                Tout télécharger ({done.length})
              </button>
            )}
            {byScore.map((c) => (
              <div key={c.id} className={`${card} !p-3 ${c.id === selected ? "!border-yellow-400" : ""}`}>
                <button className="w-full text-left" onClick={() => setSelected(c.id)}>
                  <span className="mr-2 rounded bg-yellow-400 px-1.5 text-xs font-bold text-zinc-950">{c.score}</span>
                  <span className="text-sm font-semibold">{c.title}</span>
                  <span className="mt-1 block text-xs text-zinc-400">{c.reason}</span>
                  <span className="mt-1 block text-xs text-zinc-500">
                    {Math.round(c.end_s - c.start_s)} s{fresh(c) ? " · prêt" : ""}
                  </span>
                </button>
                {fresh(c) && (
                  <button className={`${button} mt-2 w-full`} disabled={Boolean(busy)} onClick={() => downloadClip(c)}>
                    Télécharger
                  </button>
                )}
              </div>
            ))}
          </aside>
        )}

        <div className="flex flex-col gap-6 xl:flex-row">
          {videoId && (
            <div className={!hasClips || capturing ? "w-full max-w-xl" : showPlayer ? "w-full max-w-[320px] shrink-0" : "hidden"}>
              <YouTubeFrame
                box={playerBox}
                player={player}
                ready={playerReady}
                clip={hasClips ? clip : null}
                capturing={capturing}
                active={showPlayer && !capturing}
              />
            </div>
          )}
          {clip && (
            <div className="min-w-0 flex-1">
              <Editor
                key={clip.id}
                clip={clip}
                source={full ?? (covers(captures[clip.id], clip) ? captures[clip.id]!.source : null)}
                preview={!videoId || !showPlayer}
                settings={settingsOf(clip)}
                render={renders.find((r) => r.clip_id === clip.id) ?? null}
                busy={Boolean(busy)}
                ready={fresh(clip)}
                onChange={(patch) => update(clip, patch)}
                onDownload={() => downloadClip(clip)}
                onDeleted={reload}
              />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export function download(blob: Blob, title: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "clip"}.mp4`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
