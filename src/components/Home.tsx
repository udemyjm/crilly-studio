"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { run } from "@/engine/client";
import { requestStart } from "@/lib/autostart";
import { captureSupported, closeShare, openShare } from "@/lib/capture";
import { CLIP_CEILING, CLIP_FLOOR, clipLength, MAX_CLIP, MIN_CLIP, type ContentKind, type FrameMode, type ProjectOptions } from "@/lib/core/types";
import { check, deleteProject, STORAGE_LIMIT, storageUsed, type Project } from "@/lib/data";
import { removeSources, saveSource } from "@/lib/opfs";
import { browserClient } from "@/lib/supabase/client";
import { youtubeId } from "@/lib/youtube";
import { button, card, ErrorBox, field, megabytes, primary, toFailure, type Failure } from "./ui";

export const MODES: [FrameMode, string][] = [
  ["face", "Suivi du visage"],
  ["split", "Deux personnes"],
  ["gaming", "Gaming (facecam 35 / jeu 65)"],
  ["center", "Centre"],
  ["blur", "Fond flou"],
];

export default function Home({ projects }: { projects: Project[] }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [count, setCount] = useState("");
  const [minClip, setMinClip] = useState(MIN_CLIP);
  const [maxClip, setMaxClip] = useState(MAX_CLIP);
  const [language, setLanguage] = useState("auto");
  const [content, setContent] = useState<ContentKind>("youtube");
  const [mode, setMode] = useState<FrameMode>("face");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [used, setUsed] = useState<number | null>(null);

  const videoId = file ? null : youtubeId(url);
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (fileUrl && URL.revokeObjectURL(fileUrl)), [fileUrl]);

  useEffect(() => {
    storageUsed().then(setUsed, () => setUsed(null));
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    setFailure(null);
    if (!file && !videoId) {
      setFailure({ step: "Import", cause: "Aucune vidéo.", action: "Dépose un fichier ou colle un lien YouTube valide." });
      return;
    }
    setBusy(true);
    try {
      // En premier : le navigateur n'autorise le partage que dans la foulée du clic.
      if (videoId && captureSupported()) await openShare();
      const info = file ? await run("probe", { file }) : null;
      const length = clipLength({ minClip, maxClip });
      const options: ProjectOptions = { count: Math.min(15, Math.max(0, Math.round(Number(count)) || 0)), language, content, mode, minClip: length.min, maxClip: length.max };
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
      closeShare();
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
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Nombre de clips (facultatif)
            <input className={field} type="number" min={1} max={15} placeholder="Auto" value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Durée minimale (s)
            <input className={field} type="number" min={CLIP_FLOOR} max={CLIP_CEILING - 5} value={minClip || ""} onChange={(e) => setMinClip(Number(e.target.value))} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Durée maximale (s)
            <input className={field} type="number" min={CLIP_FLOOR + 5} max={CLIP_CEILING} value={maxClip || ""} onChange={(e) => setMaxClip(Number(e.target.value))} />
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
            <select className={field} value={content} onChange={(e) => setContent(e.target.value as ContentKind)}>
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
        </div>
        <ErrorBox failure={failure} />
        <button className={primary} disabled={busy}>
          {busy ? "Préparation…" : "Générer les clips"}
        </button>
        {videoId && (
          <p className="text-sm text-zinc-400">
            Autorise le partage de <strong>cet onglet avec le son</strong>. Après l&apos;analyse, la vidéo est lue clip par clip pour
            l&apos;enregistrer : laisse l&apos;onglet au premier plan, fenêtre agrandie. Avec le fichier vidéo, rien de tout ça et une
            meilleure netteté.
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
                  {project.title}
                </Link>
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
