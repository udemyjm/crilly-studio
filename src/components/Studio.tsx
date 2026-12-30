"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { run } from "@/engine/client";
import { takeStart } from "@/lib/autostart";
import {
  cachedStep,
  check,
  clipSettings,
  loadOutputs,
  loadRecordings,
  deleteRender,
  loadTranscript,
  projectOptions,
  saveRender,
  saveStep,
  type ClipRow,
  type Project,
  type RenderRow,
} from "@/lib/data";
import { generateClip, signature, type ClipSource } from "@/lib/compose";
import type { ClipSettings } from "@/lib/core/types";
import { captureRange, captureSupported, openShare } from "@/lib/capture";
import { post } from "@/lib/api";
import { buildSrt } from "@/lib/core/captions";
import type { Word } from "@/lib/core/types";
import { loadSource, saveSource } from "@/lib/opfs";
import { analyzeFile, analyzeYouTube, attachFile, forgetSelection, transcribeFile } from "@/lib/pipeline";
import { browserClient } from "@/lib/supabase/client";
import { createPlayer, youtubeId, type YouTubePlayer } from "@/lib/youtube";
import Editor from "./Editor";
import YouTubeFrame from "./YouTubeFrame";
import { button, card, day, ErrorBox, megabytes, isAbort, MiniBar, primary, ProgressBar, SourceIcon, toFailure, type Failure } from "./ui";

type Recorded = { source: ClipSource; offset: number; end: number };
/** Volume du passage ; sans lui (audio illisible), aucun silence n'est coupé. */
const levelsOf = (file: Blob) => run("audio", { file }).then((audio) => audio.levels, () => [] as number[]);
type Busy = { label: string; value: number; clipId?: string } | null;
const recKey = (projectId: string, clipId: string) => `${projectId}-rec-${clipId}`;
const mp4Key = (projectId: string, clipId: string) => `${projectId}-mp4-${clipId}`;

export default function Studio({ project }: { project: Project }) {
  const videoId = project.source_url ? youtubeId(project.source_url) : null;
  const options = projectOptions(project);
  const [clips, setClips] = useState<ClipRow[] | null>(null);
  const [renders, setRenders] = useState<RenderRow[]>([]);
  const [full, setFull] = useState<ClipSource | null>(null);
  /** Signature des MP4 gardés sur ce PC, par clip. */
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [note, setNote] = useState("");
  const abort = useRef<AbortController | null>(null);
  const playerBox = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [recording, setRecording] = useState(false);
  /** Vrai quand le lecteur filmé peut être masqué par la barre de progression. */
  const [hidden, setHidden] = useState(false);
  const [recordings, setRecordings] = useState<Record<string, Recorded>>({});
  const recorded = useRef<Record<string, Recorded>>({});
  const player = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [title, setTitle] = useState(project.title);
  // La génération dure plusieurs minutes : elle lit ces copies, toujours à jour.
  const latest = useRef({ clips: [] as ClipRow[], full: null as ClipSource | null, outputs: {} as Record<string, string> });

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
    const source = { file, key: "source", words: transcript.words, levels: audio.levels, approximate: transcript.approximate };
    latest.current.full = source;
    setFull(source);
  }, [project.id, options.language]);

  /** MP4 déjà faits et encore présents sur ce PC. */
  const loadLocal = useCallback(async () => {
    for (const [clipId, value] of await loadOutputs(project.id)) {
      if (await loadSource(mp4Key(project.id, clipId))) latest.current.outputs[clipId] = value;
    }
    setOutputs({ ...latest.current.outputs });
    for (const [clipId, { offset, end, key, words, levels }] of await loadRecordings(project.id)) {
      const file = await loadSource(recKey(project.id, clipId));
      if (file) recorded.current[clipId] = { offset, end, source: { file, key, words, levels: levels ?? (await levelsOf(file)), approximate: true, recorded: true } };
    }
    setRecordings({ ...recorded.current });
  }, [project.id]);

  /** Passage enregistré, tant que le clip tient dedans. */
  const usable = (clip: ClipRow, from: Record<string, Recorded>) => {
    const rec = from[clip.id];
    return rec && clip.start_s >= rec.offset - 0.5 && clip.end_s <= rec.end + 0.5 ? rec : null;
  };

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

  // Le lecteur connaît le titre de la vidéo : il remplace « YouTube <identifiant> ».
  useEffect(() => {
    if (!playerReady || title !== `YouTube ${videoId}`) return;
    let tries = 0;
    const timer = setInterval(() => {
      const found = player.current?.getVideoData?.().title?.trim();
      if (!found && ++tries < 20) return;
      clearInterval(timer);
      if (!found) return;
      setTitle(found);
      void browserClient().from("projects").update({ title: found }).eq("id", project.id).then();
    }, 500);
    return () => clearInterval(timer);
  }, [playerReady, title, videoId, project.id]);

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

  const progress = (label: string, value: number, clipId?: string) => setBusy({ label, value, clipId });

  const settingsOf = (clip: ClipRow) => clipSettings(clip, options);
  const isFresh = (clip: ClipRow) => latest.current.outputs[clip.id] === signature(clip, settingsOf(clip));

  async function analyze(signal: AbortSignal) {
    const file = await loadSource(`${project.id}-source`);
    if (file) setNote(await analyzeFile(project, file, progress, signal));
    else if (videoId) {
      for (let i = 0; i < 100 && !player.current?.getDuration(); i++) await new Promise((r) => setTimeout(r, 100));
      const duration = player.current?.getDuration();
      if (!duration) throw new Error("Le lecteur YouTube ne donne pas la durée : recharge la page.");
      await analyzeYouTube(project, duration, progress, signal);
    } else throw new Error("Dépose à nouveau le fichier ci-dessous.");
    const list = await reload();
    await loadFull();
    return list;
  }

  /** Produit les MP4, les garde sur le PC puis les copie en ligne sans bloquer le suivant. */
  async function render(list: ClipRow[], signal: AbortSignal) {
    const uploads: Promise<unknown>[] = [];
    let offline = "";
    for (const [i, row] of list.entries()) {
      const clip = latest.current.clips.find((c) => c.id === row.id) ?? row;
      const rec = latest.current.full ? null : usable(clip, recorded.current);
      const source = latest.current.full ?? rec?.source;
      if (!source) continue;
      const prefix = list.length > 1 ? `Clip ${i + 1}/${list.length} · ` : "";
      const step = (label: string, v: number) => progress(prefix + label, (i + v) / list.length, clip.id);
      let settings = settingsOf(clip);
      if (settings.mode === "gaming" && !settings.facecam) {
        step("Recherche de la facecam", 0);
        const facecam = await run("facecam", { file: source.file }, { signal });
        if (!facecam) setNote("Facecam introuvable : cadrage centré. Trace la zone sur le clip pour la replacer en haut.");
        settings = facecam ? { ...settings, facecam } : { ...settings, mode: "center" };
        await update(clip, { settings });
      }
      const offset = rec?.offset ?? 0;
      const result = await generateClip(
        source,
        { ...clip, start_s: clip.start_s - offset, end_s: clip.end_s - offset },
        rec ? { ...settings, removed: [], edits: {} } : settings,
        step,
        signal,
      );
      await saveSource(mp4Key(project.id, clip.id), result.blob);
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

  /** Tout d'un coup : analyse puis, dès que la vidéo est là, le MP4 de chaque clip en arrière-plan. */
  const start = () =>
    task("Génération", async (signal) => {
      let list = latest.current.clips;
      if (!list.length) list = await analyze(signal);
      if (latest.current.full) await render(list.filter((c) => !isFresh(c)), signal);
    });

  useEffect(() => {
    if (loaded && (!videoId || playerReady) && takeStart(project.id)) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule fois, au premier chargement complet
  }, [loaded, playerReady]);

  /** Autres extraits pour le même projet : la transcription est gardée, les clips actuels restent en cas d'échec. */
  const regenerate = () => {
    if (!confirm("Remplacer ces clips par de nouveaux ? Les clips actuels et leurs MP4 en ligne seront supprimés.")) return;
    void task("Nouveaux clips", async (signal) => {
      const old = renders;
      await forgetSelection(project.id, latest.current.clips);
      const list = await analyze(signal);
      for (const row of old) await deleteRender(row);
      await reload();
      if (latest.current.full) await render(list, signal);
    });
  };

  async function save(clip: ClipRow) {
    const blob = await loadSource(mp4Key(project.id, clip.id));
    if (!blob) throw new Error("MP4 introuvable sur ce PC : relance la génération.");
    download(blob, clip.title);
  }

  /** Un MP4 prêt se télécharge même pendant la préparation des autres ; un clip modifié est d'abord refait. */
  const downloadClip = (clip: ClipRow) =>
    isFresh(clip)
      ? save(clip).catch((error) => setFailure(toFailure("Téléchargement", error)))
      : task("Téléchargement", async (signal) => {
          if (!latest.current.full && !usable(clip, recorded.current)) throw new Error("Dépose le fichier de la vidéo pour générer ce clip.");
          await render([clip], signal);
          await save(clip);
        });

  /** Même mini-analyse (et même cache) que l'aperçu. */
  function scanClip(clip: ClipRow, signal?: AbortSignal) {
    const from = Math.max(0, Math.floor(clip.start_s / 10) * 10);
    const to = Math.ceil(clip.end_s / 10) * 10;
    return cachedStep(project.id, `preview:${from}:${to}`, () =>
      post<{ words: Word[]; faces: unknown[] }>("/api/preview", { url: project.source_url, from, to }, signal),
    );
  }

  const downloadSrt = (clip: ClipRow) =>
    scanClip(clip).then(
      ({ words }) => {
        const inside = words
          .filter((w) => w.start >= clip.start_s && w.end <= clip.end_s)
          .map((w) => ({ ...w, start: w.start - clip.start_s, end: w.end - clip.start_s }));
        download(new Blob([buildSrt(inside)], { type: "text/plain" }), clip.title, "srt");
      },
      (error) => setFailure(toFailure("Sous-titres", error)),
    );

  /** Sans fichier : filme le passage dans le lecteur, puis fabrique le MP4 avec les réglages choisis. */
  async function recordClip(clip: ClipRow) {
    let stream: MediaStream;
    try {
      stream = await openShare(); // en premier : le navigateur exige le clic
    } catch (error) {
      return setFailure(toFailure("Enregistrement", error));
    }
    await task("Enregistrement", async (signal) => {
      const step = (label: string, v: number) => progress(label, v, clip.id);
      let shot;
      try {
        setRecording(true);
        await new Promise((r) => setTimeout(r, 500)); // le temps que le lecteur s'agrandisse
        if (!player.current || !stage.current) throw new Error("Lecteur YouTube indisponible : recharge la page.");
        const range = { start: clip.start_s, end: clip.end_s };
        shot = await captureRange(stream, player.current, stage.current, range, (v) => step("Enregistrement, ne touche à rien", v), signal, () =>
          setHidden(true),
        );
      } finally {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        setHidden(false);
      }
      step("Sous-titres", 0);
      const scan = await scanClip(clip, signal);
      const { offset, blob: file } = shot;
      const key = `record:${clip.id}:${Date.now()}`;
      const words = scan.words.map((w) => ({ ...w, start: w.start - offset, end: w.end - offset }));
      const end = clip.end_s + 1;
      // Le passage est gardé : aperçu complet et nouveaux réglages sans réenregistrer.
      await saveSource(recKey(project.id, clip.id), file);
      step("Repérage des silences", 0);
      const levels = await levelsOf(file);
      await saveStep(project.id, `record:${clip.id}`, { offset, end, key, words, levels });
      recorded.current[clip.id] = { offset, end, source: { file, key, words, levels, approximate: true, recorded: true } };
      setRecordings({ ...recorded.current });
      await render([clip], signal);
      await save(clip);
    });
  }

  const downloadAll = async (list: ClipRow[]) => {
    for (const clip of list) {
      const blob = await loadSource(mp4Key(project.id, clip.id));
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
      await saveSource(`${project.id}-source`, file);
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

  /** Sur petit écran l'aperçu se déplie sous le clip choisi : on le garde en vue. */
  function select(id: string) {
    setSelected(id);
    if (window.matchMedia("(max-width: 1023px)").matches) {
      setTimeout(() => document.getElementById(`clip-${id}`)?.scrollIntoView({ behavior: "smooth" }), 100);
    }
  }

  const clip = clips?.find((c) => c.id === selected) ?? null;
  const byScore = [...(clips ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const hasClips = Boolean(clips?.length);
  const needsFile = !full && clips !== null;
  const fresh = (c: ClipRow) => outputs[c.id] === signature(c, settingsOf(c));
  const done = byScore.filter(fresh);
  const pending = byScore.filter((c) => !fresh(c));
  // Sans le fichier, le lecteur YouTube sert d'aperçu.
  const rec = clip && !full ? usable(clip, recordings) : null;
  const showPlayer = Boolean(videoId) && (!clip || (!full && !rec));
  const cancel = () => abort.current?.abort();
  const status = busy && hasClips ? <MiniBar label={busy.label} value={busy.value} onCancel={cancel} /> : null;

  return (
    <main className="mx-auto max-w-7xl px-4 py-6">
      <header className="flex flex-wrap items-center gap-3">
        <Link href="/" className="text-sm text-zinc-400 hover:text-zinc-100">
          ← Projets
        </Link>
        <h1 className="min-w-0 truncate text-xl font-bold"><SourceIcon type={project.source_type} />
          {title}
        </h1>
        <span className="text-sm text-zinc-500">{day(project.created_at)}</span>
      </header>

      <div className="mt-4 flex flex-col gap-3">
        {busy && !hasClips && <ProgressBar label={busy.label} value={busy.value} onCancel={cancel} />}
        <ErrorBox failure={failure} />
        {note && <p className="text-sm text-zinc-300">{note}</p>}
        {full?.approximate && <p className="text-sm text-amber-300">Horodatage approximatif (modèle de repli) : vérifie les sous-titres.</p>}
      </div>

      {needsFile && (
        <section className={`${card} mt-4 text-sm ${hasClips ? "!border-yellow-400" : ""}`}>
          <label className="flex flex-wrap items-center gap-3">
            <span>
              {project.source_type === "youtube"
                ? "Pour obtenir les MP4, dépose le fichier de cette vidéo (l'original de préférence, plus net que la copie de YouTube Studio). Ils se préparent ensuite tout seuls."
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

      <div className={hasClips ? "mt-6 flex flex-col gap-2 lg:grid lg:grid-cols-[18rem_1fr] lg:gap-6" : "mt-4"}>
        {hasClips && (
          <aside className="contents lg:flex lg:flex-col lg:gap-2">
            {(videoId || full) && (
              <button className={button} style={{ order: -1 }} disabled={Boolean(busy) || (Boolean(videoId) && !playerReady)} onClick={regenerate}>
                Régénérer les clips
              </button>
            )}
            {full && pending.length > 0 && (
              <button className={primary} disabled={Boolean(busy) || (Boolean(videoId) && !playerReady)} onClick={start}>
                Continuer la génération ({pending.length})
              </button>
            )}
            {done.length > 0 && (
              <button className={pending.length ? button : primary} onClick={() => downloadAll(done)}>
                Tout télécharger ({done.length})
              </button>
            )}
            {byScore.map((c, i) => (
              <div key={c.id} style={{ order: 2 * i }} id={`clip-${c.id}`} className={`${card} !p-3 ${c.id === selected ? "!border-yellow-400" : ""}`}>
                <button className="w-full text-left" onClick={() => select(c.id)}>
                  <span className="mr-2 rounded bg-yellow-400 px-1.5 text-xs font-bold text-zinc-950">{c.score}</span>
                  <span className="text-sm font-semibold">{c.title}</span>
                  <span className="mt-1 block text-xs text-zinc-400">{c.reason}</span>
                  <span className="mt-1 block text-xs text-zinc-500">
                    {Math.round(c.end_s - c.start_s)} s{fresh(c) ? " · prêt" : busy?.clipId === c.id ? " · en préparation" : ""}
                    {renders.filter((r) => r.clip_id === c.id).map((r) => ` · en ligne ${megabytes(Number(r.size_bytes))}`)}
                  </span>
                </button>
                {fresh(c) && (
                  <button className={`${button} mt-2 w-full`} onClick={() => downloadClip(c)}>
                    Télécharger
                  </button>
                )}
              </div>
            ))}
          </aside>
        )}

        <div
          style={{ "--under": 2 * byScore.findIndex((c) => c.id === selected) + 1 } as CSSProperties}
          className="order-[var(--under)] flex min-w-0 flex-col gap-6 lg:order-none xl:flex-row"
        >
          {videoId && (
            <div className={!hasClips ? "w-full max-w-xl" : showPlayer ? "w-full max-w-[320px] shrink-0" : "hidden"}>
              <YouTubeFrame box={playerBox} player={player} ready={playerReady} url={project.source_url!} clip={hasClips ? clip : null} stage={stage} recording={recording} settings={clip ? settingsOf(clip) : null} active={showPlayer} />
              {showPlayer && status}
            </div>
          )}
          {clip && (
            <div className="min-w-0 flex-1">
              <Editor
                key={clip.id}
                clip={clip}
                source={full ?? rec?.source ?? null}
                offset={rec?.offset ?? 0}
                onSrt={videoId ? () => downloadSrt(clip) : null}
                preview={!showPlayer}
                status={showPlayer ? null : status}
                settings={settingsOf(clip)}
                render={renders.find((r) => r.clip_id === clip.id) ?? null}
                busy={Boolean(busy)}
                ready={fresh(clip)}
                onChange={(patch) => update(clip, patch)}
                onDownload={() => downloadClip(clip)}
                onFile={addFile}
                onRecord={videoId && playerReady && captureSupported() ? () => recordClip(clip) : null}
                onDeleted={reload}
              />
            </div>
          )}
        </div>
      </div>
      {recording && busy && (
        <div className={`fixed z-[60] ${hidden ? "inset-0 flex items-center justify-center bg-zinc-950 p-6" : "inset-x-4 bottom-2"}`}>
          <div className={hidden ? "w-full max-w-md" : ""}>
            <ProgressBar label={busy.label} value={busy.value} onCancel={cancel} />
          </div>
        </div>
      )}
    </main>
  );
}

export function download(blob: Blob, title: string, extension = "mp4") {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "clip"}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
