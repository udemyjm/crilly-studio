"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { run } from "@/engine/client";
import { captureRange, captureSupported } from "@/lib/capture";
import { check, clipSettings, loadTranscript, projectOptions, type ClipRow, type Project, type RenderRow } from "@/lib/data";
import { generateClip, type ClipSource } from "@/lib/compose";
import type { ClipSettings } from "@/lib/core/types";
import { loadSource, saveSource } from "@/lib/opfs";
import { analyzeFile, analyzeYouTube, attachFile, transcribeFile } from "@/lib/pipeline";
import { browserClient } from "@/lib/supabase/client";
import { createPlayer, youtubeId, type YouTubePlayer } from "@/lib/youtube";
import Editor from "./Editor";
import { button, card, ErrorBox, isAbort, primary, ProgressBar, toFailure, type Failure } from "./ui";

type Busy = { label: string; value: number } | null;

export default function Studio({ project }: { project: Project }) {
  const videoId = project.source_url ? youtubeId(project.source_url) : null;
  const options = projectOptions(project);
  const [clips, setClips] = useState<ClipRow[] | null>(null);
  const [renders, setRenders] = useState<RenderRow[]>([]);
  const [full, setFull] = useState<ClipSource | null>(null);
  const [captures, setCaptures] = useState<Record<string, ClipSource>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [note, setNote] = useState("");
  const abort = useRef<AbortController | null>(null);
  const playerBox = useRef<HTMLDivElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);

  const reload = useCallback(async () => {
    const db = browserClient();
    const list = check("Clips", await db.from("clips").select("*").eq("project_id", project.id).order("position")) ?? [];
    const ids = list.map((c) => c.id);
    const stored = ids.length ? (check("Clips", await db.from("renders").select("*").in("clip_id", ids)) ?? []) : [];
    setClips(list);
    setRenders(stored);
    setSelected((current) => (list.some((c) => c.id === current) ? current : (list[0]?.id ?? null)));
  }, [project.id]);

  /** Recharge la vidéo gardée sur le PC et sa transcription. */
  const loadFull = useCallback(async () => {
    const file = await loadSource(`${project.id}-source`);
    const transcript = await loadTranscript(project.id);
    if (!file || !transcript) return;
    const audio = await transcribeFile(project.id, "source", file, options.language, () => {}, new AbortController().signal);
    setFull({ file, key: "source", offset: 0, words: transcript.words, levels: audio.levels, approximate: transcript.approximate });
  }, [project.id, options.language]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chargement initial
    Promise.all([reload(), loadFull()]).catch((error) => setFailure(toFailure("Chargement", error)));
    return () => abort.current?.abort();
  }, [reload, loadFull]);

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

  const analyze = () =>
    task("Analyse", async (signal) => {
      const file = await loadSource(`${project.id}-source`);
      if (file) setNote(await analyzeFile(project, file, progress, signal));
      else if (videoId && player.current) {
        const duration = player.current.getDuration();
        if (!duration) throw new Error("Durée de la vidéo inconnue : attends que le lecteur soit prêt.");
        setNote(await analyzeYouTube(project, duration, progress, signal));
      } else throw new Error("Dépose à nouveau le fichier ci-dessous.");
      await Promise.all([reload(), loadFull()]);
    });

  const addFile = (file: File) =>
    task("Import du fichier", async (signal) => {
      const info = await run("probe", { file });
      if (project.duration_s && Math.abs(info.duration - project.duration_s) > 5) {
        throw new Error("Ce fichier n'a pas la même durée que la vidéo du projet.");
      }
      if (!(await saveSource(`${project.id}-source`, file))) {
        throw new Error("Le navigateur n'a pas pu garder le fichier : libère de l'espace disque.");
      }
      if (clips?.length) {
        await attachFile(project, file, progress, signal);
        await Promise.all([reload(), loadFull()]);
      }
    });

  /** Source du clip : fichier complet, sinon capture déjà faite pour ces temps. */
  const sourceFor = (clip: ClipRow) => full ?? captures[`${clip.id}:${clip.start_s}:${clip.end_s}`] ?? null;

  const capture = (clip: ClipRow) =>
    task("Capture", async (signal) => {
      if (!player.current || !playerBox.current) throw new Error("Lecteur YouTube non prêt.");
      const shot = await captureRange(player.current, playerBox.current, clip.start_s, clip.end_s, (v) => progress("Capture en cours", v), signal);
      const key = `capture-${clip.id}-${Math.round(clip.start_s * 10)}-${Math.round(clip.end_s * 10)}`;
      await saveSource(`${project.id}-${key}`, shot.blob);
      const t = await transcribeFile(project.id, key, shot.blob, options.language, progress, signal);
      setCaptures((c) => ({
        ...c,
        [`${clip.id}:${clip.start_s}:${clip.end_s}`]: { file: shot.blob, key, offset: shot.offset, words: t.words, levels: t.levels, approximate: t.approximate },
      }));
      setNote(`Capture obtenue en ${shot.width}×${shot.height}. Pour une qualité maximale, dépose le fichier d'origine.`);
    });

  async function update(clip: ClipRow, patch: { start_s?: number; end_s?: number; settings?: ClipSettings }) {
    const next = { ...clip, ...patch } as ClipRow;
    setClips((list) => list?.map((c) => (c.id === clip.id ? next : c)) ?? null);
    const { error } = await browserClient()
      .from("clips")
      .update({ start_s: next.start_s, end_s: next.end_s, settings: next.settings })
      .eq("id", clip.id);
    if (error) setFailure(toFailure("Enregistrement", new Error(error.message)));
  }

  const generate = (list: ClipRow[]) =>
    task("Génération", async (signal) => {
      const problems: string[] = [];
      for (const [i, clip] of list.entries()) {
        const source = sourceFor(clip);
        if (!source) throw new Error(`« ${clip.title} » : dépose le fichier ou capture ce clip d'abord.`);
        const prefix = list.length > 1 ? `Clip ${i + 1}/${list.length} · ` : "";
        const result = await generateClip(source, clip, clipSettings(clip, options.mode), (l, v) => progress(prefix + l, v), signal);
        if (list.length === 1 || !result.stored) download(result.blob, clip.title);
        if (!result.stored) problems.push(result.storageError);
      }
      await reload();
      if (problems.length) setNote(`Clip téléchargé mais non enregistré en ligne : ${problems[0]}`);
      else setNote(list.length > 1 ? "Clips générés : télécharge-les depuis la liste." : "Clip généré et enregistré.");
    });

  const clip = clips?.find((c) => c.id === selected) ?? null;
  const byScore = [...(clips ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const needsFile = !full && clips !== null;

  return (
    <main className="mx-auto max-w-7xl px-4 py-6">
      <header className="flex flex-wrap items-center gap-3">
        <Link href="/" className="text-sm text-zinc-400 hover:text-zinc-100">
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
                ? "Pour la meilleure qualité, dépose le fichier d'origine (ex. téléchargé depuis YouTube Studio) :"
                : "La vidéo n'est pas sur ce navigateur. Redépose-la :"}
            </span>
            <input type="file" accept="video/*,.mkv" disabled={Boolean(busy)} onChange={(e) => e.target.files?.[0] && addFile(e.target.files[0])} />
          </label>
        </section>
      )}

      {videoId && (
        <section className={full ? "hidden" : "mt-4"}>
          <div ref={playerBox} className="aspect-video w-full max-w-xl overflow-hidden rounded-xl bg-black" />
          <p className="mt-1 text-xs text-zinc-500">
            Sans fichier, chaque clip se capture en temps réel, en plein écran : ne change pas d&apos;onglet.
            {typeof window !== "undefined" && !captureSupported() ? " Ce navigateur ne permet pas la capture." : ""}
          </p>
        </section>
      )}

      {clips?.length === 0 && (
        <div className="mt-6">
          <button className={primary} onClick={analyze} disabled={Boolean(busy) || (Boolean(videoId) && !playerReady)}>
            Lancer l&apos;analyse
          </button>
        </div>
      )}

      {clips && clips.length > 0 && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[18rem_1fr]">
          <aside className="flex flex-col gap-2">
            {byScore.map((c) => {
              const stored = renders.find((r) => r.clip_id === c.id);
              return (
                <div key={c.id} className={`${card} !p-3 ${c.id === selected ? "!border-yellow-400" : ""}`}>
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Sélectionner ${c.title}`}
                      className="mt-1"
                      checked={checked.includes(c.id)}
                      onChange={(e) => setChecked((l) => (e.target.checked ? [...l, c.id] : l.filter((x) => x !== c.id)))}
                    />
                    <button className="min-w-0 flex-1 text-left" onClick={() => setSelected(c.id)}>
                      <span className="mr-2 rounded bg-yellow-400 px-1.5 text-xs font-bold text-zinc-950">{c.score}</span>
                      <span className="text-sm font-semibold">{c.title}</span>
                      <span className="mt-1 block text-xs text-zinc-400">{c.reason}</span>
                      <span className="mt-1 block text-xs text-zinc-500">
                        {Math.round(c.end_s - c.start_s)} s{stored ? " · enregistré" : ""}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
            <button className={button} disabled={Boolean(busy) || !checked.length} onClick={() => generate(byScore.filter((c) => checked.includes(c.id)))}>
              Générer la sélection ({checked.length})
            </button>
          </aside>

          {clip && (
            <div>
              {!sourceFor(clip) && videoId && (
                <button className={`${primary} mb-4`} disabled={Boolean(busy) || !playerReady} onClick={() => capture(clip)}>
                  Capturer ce clip depuis YouTube
                </button>
              )}
              <Editor
                key={clip.id}
                clip={clip}
                source={sourceFor(clip)}
                settings={clipSettings(clip, options.mode)}
                render={renders.find((r) => r.clip_id === clip.id) ?? null}
                busy={Boolean(busy)}
                onChange={(patch) => update(clip, patch)}
                onGenerate={() => generate([clip])}
                onDeleted={reload}
              />
            </div>
          )}
        </div>
      )}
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
