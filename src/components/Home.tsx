"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { run } from "@/engine/client";
import { requestStart } from "@/lib/autostart";
import { AUTO_LENGTH, CAPTION_SIZE, CLIP_CEILING, CLIP_FLOOR, clipLength, MAX_CLIP, MIN_CLIP, type CaptionStyle, type ContentKind, type FrameMode, type ProjectOptions } from "@/lib/core/types";
import { check, deleteProject, deleteRender, STORAGE_LIMIT, storageUsed, type Project, type RenderRow } from "@/lib/data";
import { removeSources, saveSource } from "@/lib/opfs";
import { browserClient } from "@/lib/supabase/client";
import { youtubeId } from "@/lib/youtube";
import { button, card, ErrorBox, field, day, megabytes, primary, SourceIcon, toFailure, type Failure } from "./ui";

export const MODES: [FrameMode, string][] = [
  ["face", "Suivi du visage"],
  ["split", "Deux personnes"],
  ["gaming", "Gaming (visage en haut, jeu en bas)"],
  ["center", "Centre"],
  ["blur", "Fond flou"],
];

export const CAPTION_STYLES: [CaptionStyle, string][] = [
  ["hormozi", "Hormozi Bold"],
  ["neon", "Neon Cyber"],
  ["minimal", "Minimal Clean"],
  ["karaoke", "Karaoke Box"],
  ["none", "Sans sous-titres"],
];

export default function Home({ projects }: { projects: Project[] }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [minClip, setMinClip] = useState(MIN_CLIP);
  const [maxClip, setMaxClip] = useState(MAX_CLIP);
  const [auto, setAuto] = useState(false);
  const [language, setLanguage] = useState("auto");
  const [content, setContent] = useState<ContentKind>("youtube");
  const [mode, setMode] = useState<FrameMode>("face");
  const [style, setStyle] = useState<CaptionStyle>("hormozi");
  const [size, setSize] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [used, setUsed] = useState<number | null>(null);

  const videoId = file ? null : youtubeId(url);
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (fileUrl && URL.revokeObjectURL(fileUrl)), [fileUrl]);

  /** MP4 en ligne de chaque projet. */
  const [online, setOnline] = useState<Record<string, RenderRow[]>>({});

  useEffect(() => {
    storageUsed().then(setUsed, () => setUsed(null));
    const db = browserClient();
    Promise.all([db.from("renders").select("*"), db.from("clips").select("id, project_id")]).then(([renders, clips]) => {
      const owner = new Map((clips.data ?? []).map((c) => [c.id, c.project_id]));
      const found: Record<string, RenderRow[]> = {};
      for (const row of renders.data ?? []) (found[owner.get(row.clip_id) ?? ""] ??= []).push(row);
      setOnline(found);
    });
  }, []);

  async function free(project: Project) {
    if (!confirm(`Supprimer les MP4 en ligne de « ${project.title} » ? Le projet et ses clips restent.`)) return;
    try {
      for (const row of online[project.id] ?? []) await deleteRender(row);
      setOnline((current) => ({ ...current, [project.id]: [] }));
      setUsed(await storageUsed());
    } catch (error) {
      setFailure(toFailure("Suppression", error));
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    if (!file && !videoId) {
      setFailure({ step: "Import", cause: "Aucune vidéo.", action: "Dépose un fichier ou colle un lien YouTube valide." });
      return;
    }
    setBusy(true);
    try {
      const info = file ? await run("probe", { file }) : null;
      const length = auto ? AUTO_LENGTH : clipLength({ minClip, maxClip });
      // count 0 : l'IA garde tous les bons extraits.
      const options: ProjectOptions = { count: 0, language, content, mode, minClip: length.min, maxClip: length.max, style, size };
      const row = check(
        "Création du projet",
        await browserClient()
          .from("projects")
          .insert({
            title: file ? file.name.replace(/\.[^.]+$/, "") : `YouTube ${videoId}`,
            source_type: file ? "file" : "youtube",
            source_url: file ? null : `https://www.youtube.com/watch?v=${videoId}`,
            file_name: file?.name ?? null,
            duration_s: info?.duration ?? null,
            options,
          })
          .select("id")
          .single(),
      )!;
      if (file) await saveSource(`${row.id}-source`, file);
      requestStart(row.id);
      router.push(`/projects/${row.id}`);
    } catch (error) {
      setFailure(toFailure("Import", error));
      setBusy(false);
    }
  }

  async function remove(project: Project) {
    if (!confirm(`Supprimer « ${project.title} » et ses clips enregistrés ?`)) return;
    try {
      await deleteProject(project.id);
      await removeSources(project.id);
      setUsed(await storageUsed());
      router.refresh();
    } catch (error) {
      setFailure(toFailure("Suppression", error));
    }
  }

  const ratio = used === null ? 0 : used / STORAGE_LIMIT;

  return (
    <>
      <form onSubmit={create} className={`${card} mt-8 flex flex-col gap-4`}>
        <label
          className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed border-zinc-700 p-8 text-center hover:border-yellow-400"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            setFile(e.dataTransfer.files[0] ?? null);
          }}
        >
          <span className="font-semibold">{file ? file.name : "Dépose une vidéo ou clique pour la choisir"}</span>
          <span className="text-sm text-zinc-400">
            {file ? megabytes(file.size) : "Meilleure qualité. La vidéo reste sur ton PC."}
          </span>
          <input type="file" accept="video/*,.mkv" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Ou un lien YouTube (vidéo publique)
          <input className={field} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" disabled={Boolean(file)} />
          {url && !file && !videoId && <span className="text-amber-300">Lien non reconnu.</span>}
        </label>
        {videoId && (
          <iframe
            title="Aperçu de la vidéo"
            src={`https://www.youtube.com/embed/${videoId}`}
            className="aspect-video w-full max-w-xl rounded-lg bg-black"
            allow="encrypted-media; picture-in-picture"
          />
        )}
        {fileUrl && <video src={fileUrl} controls className="aspect-video w-full max-w-xl rounded-lg bg-black" />}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Durée des clips automatique (l&apos;IA choisit, 15 à 90 s)
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Durée minimale (s)
            <input className={field} type="number" min={CLIP_FLOOR} max={CLIP_CEILING - 5} disabled={auto} value={auto ? "" : minClip || ""} onChange={(e) => setMinClip(Number(e.target.value))} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Durée maximale (s)
            <input className={field} type="number" min={CLIP_FLOOR + 5} max={CLIP_CEILING} disabled={auto} value={auto ? "" : maxClip || ""} onChange={(e) => setMaxClip(Number(e.target.value))} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Langue
            <select className={field} value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="auto">Automatique</option>
              <option value="fr">Français</option>
              <option value="en">Anglais</option>
              <option value="es">Espagnol</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Contenu
            <select className={field} value={content} onChange={(e) => {
              const next = e.target.value as ContentKind;
              setContent(next);
              setMode(next === "gaming" ? "gaming" : "face");
            }}>
              <option value="youtube">Vidéo / podcast</option>
              <option value="gaming">Gaming</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Cadrage
            <select className={field} value={mode} onChange={(e) => setMode(e.target.value as FrameMode)}>
              {MODES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Sous-titres
            <select className={field} value={style} onChange={(e) => setStyle(e.target.value as CaptionStyle)}>
              {CAPTION_STYLES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Taille des sous-titres ({Math.round(size * 100)} %)
            <input className="h-10 accent-yellow-400" type="range" {...CAPTION_SIZE} value={size} disabled={style === "none"} onChange={(e) => setSize(Number(e.target.value))} />
          </label>
        </div>
        <ErrorBox failure={failure} />
        <button className={primary} disabled={busy}>
          {busy ? "Préparation…" : "Générer les clips"}
        </button>
        {videoId && (
          <p className="text-sm text-zinc-400">
            Un lien donne l&apos;analyse et un aperçu des passages. Pour les MP4, il faudra déposer le fichier de la vidéo : YouTube ne le
            fournit pas à l&apos;application.
          </p>
        )}
        <p className="text-xs text-zinc-500">Utilise uniquement des contenus qui sont à toi ou que tu es autorisé à réutiliser.</p>
      </form>

      <section className="mt-8">
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold">Projets</h2>
          {used !== null && (
            <span className={`text-sm ${ratio >= 0.8 ? "text-red-400" : "text-zinc-400"}`}>
              Stockage : {megabytes(used)} sur 1 Go{ratio >= 0.8 ? " : presque plein, supprime des clips" : ""}
            </span>
          )}
        </div>
        {used !== null && (
          <div className="mt-2 h-1.5 overflow-hidden rounded bg-zinc-800">
            <div className={ratio >= 0.8 ? "h-full bg-red-500" : "h-full bg-zinc-400"} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
          </div>
        )}
        {projects.length === 0 ? (
          <p className="mt-4 text-zinc-400">Aucun projet pour le moment.</p>
        ) : (
          <ul className="mt-4 divide-y divide-zinc-800">
            {projects.map((project) => (
              <li key={project.id} className="flex items-center justify-between gap-3 py-3">
                <Link href={`/projects/${project.id}`} className="min-w-0 truncate hover:text-yellow-400">
                  <SourceIcon type={project.source_type} />
                  {project.title}
                  <span className="ml-2 text-xs text-zinc-500">{day(project.created_at)}</span>
                </Link>
                {Boolean(online[project.id]?.length) && (
                  <button
                    className="ml-auto shrink-0 text-xs text-zinc-500 hover:text-red-400"
                    title="Supprimer les MP4 en ligne de ce projet"
                    onClick={() => free(project)}
                  >
                    {online[project.id]!.length} MP4 · {megabytes(online[project.id]!.reduce((sum, r) => sum + Number(r.size_bytes), 0))} ✕
                  </button>
                )}
                <button className={button} onClick={() => remove(project)}>
                  Supprimer
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
