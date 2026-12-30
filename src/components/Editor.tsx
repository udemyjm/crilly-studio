"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { run } from "@/engine/client";
import type { Scene } from "@/engine/draw";
import type { Framing } from "@/engine/protocol";
import { buildSrt } from "@/lib/core/captions";
import { outputDuration } from "@/lib/core/timeline";
import { CAPTION_SIZE, type CaptionPosition, type CaptionStyle, type ClipSettings, type FrameMode, type Rect } from "@/lib/core/types";
import { clipRange, framingFor, timeline, type ClipSource } from "@/lib/compose";
import { deleteRender, type ClipRow, type RenderRow } from "@/lib/data";
import FacecamPicker from "./FacecamPicker";
import { CAPTION_STYLES, MODES } from "./Home";
import Preview from "./Preview";
import TranscriptEditor from "./TranscriptEditor";
import { button, card, clock, ErrorBox, field, isAbort, megabytes, primary, ProgressBar, toFailure, type Failure } from "./ui";
import Waveform from "./Waveform";

const POSITIONS: [CaptionPosition, string][] = [
  ["auto", "Automatique (évite le visage)"],
  ["top", "Haut"],
  ["middle", "Milieu"],
  ["bottom", "Bas"],
];

type Props = {
  clip: ClipRow;
  source: ClipSource | null;
  /** Avancement de la préparation, sous l'aperçu. */
  status: ReactNode;
  /** Faux quand l'aperçu est affiché ailleurs (lecteur YouTube). */
  preview: boolean;
  settings: ClipSettings;
  render: RenderRow | null;
  busy: boolean;
  /** Un MP4 à jour est déjà prêt sur ce PC. */
  ready: boolean;
  onChange: (patch: { start_s?: number; end_s?: number; settings?: ClipSettings }) => void;
  onDownload: () => void;
  onFile: (file: File) => void;
  /** Null quand l'enregistrement d'écran est impossible (téléphone, autre navigateur). */
  onRecord: (() => void) | null;
  /** Temps de la vidéo au début de `source` (non nul pour un passage enregistré). */
  offset: number;
  /** Sous-titres demandés quand la vidéo n'est pas là. */
  onSrt: (() => void) | null;
  onDeleted: () => void;
};

export default function Editor({ clip, source, preview, status, settings, render, busy, ready, onChange, onDownload, onFile, onRecord, offset, onSrt, onDeleted }: Props) {
  const [framing, setFraming] = useState<{ key: string; data: Framing } | null>(null);
  const [analysing, setAnalysing] = useState<number | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [copied, setCopied] = useState(false);
  const set = (patch: Partial<ClipSettings>) => onChange({ settings: { ...settings, ...patch } });
  const range = source ? clipRange(clip) : null;
  const start = range ? Math.max(0, range.start - offset) : 0;
  const end = range ? range.end - offset : 0;
  // Passage enregistré : pas de retouche mot à mot, seuls les silences entendus sont coupés.
  const cut = useMemo(
    () => (source?.recorded ? { ...settings, removed: [], edits: {} } : settings),
    [source, settings],
  );

  const zoneKey = settings.mode === "gaming" && settings.facecam ? JSON.stringify(settings.facecam) : "";
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const zone = zoneKey ? (JSON.parse(zoneKey) as Rect) : null;
    const request = framingFor(clip.project_id, source, start, end, setAnalysing, controller.signal, zone);
    request.promise.then(
      (data) => {
        setFraming({ key: request.key, data });
        setAnalysing(null);
      },
      (error) => {
        setAnalysing(null);
        if (!isAbort(error) && !controller.signal.aborted) setFailure(toFailure("Cadrage", error));
      },
    );
    return () => controller.abort();
  }, [clip.project_id, source, start, end, zoneKey]);

  const current = useRef(settings);
  useEffect(() => {
    current.current = settings;
  });
  // Mode gaming : la facecam est repérée toute seule, la zone reste modifiable.
  const needsFacecam = settings.mode === "gaming" && !settings.facecam;
  useEffect(() => {
    if (!source || !needsFacecam) return;
    const controller = new AbortController();
    run("facecam", { file: source.file }, { signal: controller.signal }).then(
      (facecam) => facecam && !controller.signal.aborted && onChange({ settings: { ...current.current, facecam } }),
      () => {}, // Le sélecteur ci-dessous permet de la tracer à la main.
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancé seulement si la vidéo ou le besoin change
  }, [source, needsFacecam]);

  // Les tableaux d'un réglage changent d'identité à chaque lecture : on compare leur contenu.
  const textKey = JSON.stringify([cut.removed, cut.edits, cut.trimSilences]);
  const edit = useMemo(
    () => (source ? timeline(source, start, end, cut) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, start, end, textKey],
  );
  const sceneKey = JSON.stringify([settings.mode, settings.facecam, settings.shots, settings.style, settings.position, settings.size, settings.hookTitle, settings.blur]);
  const scene: Scene | null = useMemo(
    () =>
      framing && edit
        ? {
            framing: framing.data,
            mode: settings.mode,
            facecam: settings.facecam,
            overrides: settings.shots,
            style: settings.style,
            position: settings.position,
            size: settings.size,
            blur: settings.blur,
            hook: settings.hookTitle ? clip.title : null,
            words: edit.words,
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [framing, edit, sceneKey, clip.title],
  );

  const setRange = (a: number, b: number) => {
    onChange({ start_s: Math.round((a + offset) * 10) / 10, end_s: Math.round((b + offset) * 10) / 10 });
  };

  const description = `${clip.title}\n\n${clip.description ?? ""}`.trim();

  function srt() {
    if (!edit) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([buildSrt(edit.words)], { type: "text/plain" }));
    link.download = "sous-titres.srt";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async function stored() {
    if (!render) return;
    try {
      if (confirm("Supprimer le MP4 enregistré en ligne ?")) {
        await deleteRender(render);
        onDeleted();
      }
    } catch (error) {
      setFailure(toFailure("Stockage", error));
    }
  }

  return (
    <div className={preview ? "grid gap-6 xl:grid-cols-[320px_1fr]" : "grid gap-6"}>
      <div className={preview ? "" : "hidden"}>
        {source && edit && scene ? (
          <Preview file={source.file} segments={edit.segments} scene={scene} />
        ) : (
          <div className="flex aspect-[9/16] w-full max-w-[320px] items-center justify-center rounded-xl bg-zinc-900 p-4 text-center text-sm text-zinc-500">
            {source ? "Analyse du cadrage…" : "Aperçu disponible avec le fichier."}
          </div>
        )}
        <div className="max-w-[320px]">
          {status}
          {!status && analysing !== null && <div className="mt-2"><ProgressBar label="Cadrage" value={analysing} /></div>}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <ErrorBox failure={failure} />
        <section className={card}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              Début (s)
              <input className={`${field} w-28`} type="number" step={0.1} min={0} value={clip.start_s}
                onChange={(e) => Number(e.target.value) < clip.end_s - 1 && onChange({ start_s: Number(e.target.value) })} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              Fin (s)
              <input className={`${field} w-28`} type="number" step={0.1} value={clip.end_s}
                onChange={(e) => Number(e.target.value) > clip.start_s + 1 && onChange({ end_s: Number(e.target.value) })} />
            </label>
            <span className="pb-2 text-sm text-zinc-400">
              {edit ? `Durée finale ${clock(outputDuration(edit.segments))}` : `Durée ${clock(clip.end_s - clip.start_s)}`}
            </span>
          </div>
          {source && !source.recorded && <div className="mt-3"><Waveform levels={source.levels} start={start} end={end} onChange={setRange} /></div>}
        </section>

        <section className={`${card} grid gap-3 sm:grid-cols-3`}>
          <label className="flex flex-col gap-1 text-xs text-zinc-400">
            Cadrage
            <select className={field} value={settings.mode} onChange={(e) => set({ mode: e.target.value as FrameMode })}>
              {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-zinc-400">
            Sous-titres
            <select className={field} value={settings.style} onChange={(e) => set({ style: e.target.value as CaptionStyle })}>
              {CAPTION_STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-zinc-400">
            Position
            <select className={field} value={settings.position} onChange={(e) => set({ position: e.target.value as CaptionPosition })}>
              {POSITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {settings.mode === "blur" && (
            <label className="flex flex-col gap-1 text-xs text-zinc-400 sm:col-span-3">
              Intensité du flou ({Math.round((settings.blur ?? 1) * 100)} %)
              <input className="accent-yellow-400" type="range" min={0} max={3} step={0.25} value={settings.blur ?? 1}
                onChange={(e) => set({ blur: Number(e.target.value) })} />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-zinc-400 sm:col-span-3">
            Taille des sous-titres ({Math.round(settings.size * 100)} %)
            <input className="accent-yellow-400" type="range" {...CAPTION_SIZE} value={settings.size} disabled={settings.style === "none"}
              onChange={(e) => set({ size: Number(e.target.value) })} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.hookTitle} onChange={(e) => set({ hookTitle: e.target.checked })} /> Titre d&apos;accroche
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={cut.trimSilences} onChange={(e) => set({ trimSilences: e.target.checked })} /> Retirer silences et hésitations
          </label>
          <label className="flex flex-col gap-1 text-xs text-zinc-400 sm:col-span-3">
            Qualité d&apos;export
            <select className={field} value={settings.light ? "720" : "1080"} onChange={(e) => set({ light: e.target.value === "720" })}>
              <option value="1080">1080p (meilleure qualité)</option>
              <option value="720">720p (encodage plus rapide)</option>
            </select>
          </label>
        </section>

        {source && settings.mode === "gaming" && (
          <section className={card}>
            <FacecamPicker file={source.file} time={start + 1} value={settings.facecam} onChange={(facecam) => set({ facecam })} />
          </section>
        )}

        {framing && framing.data.shots.length > 0 && (
          <details className={card}>
            <summary className="cursor-pointer text-sm font-semibold">Correction du cadrage par plan</summary>
            <ul className="mt-3 flex max-h-64 flex-col gap-3 overflow-y-auto">
              {framing.data.shots.map((shot, i) => {
                if (shot.end <= start || shot.start >= end) return null;
                const override = settings.shots[i] ?? {};
                // Les numéros de plan dépendent de l'analyse : une correction vaut pour la plage analysée.
                const update = (next: typeof override) => set({ shots: { ...settings.shots, [i]: next } });
                return (
                  <li key={i} className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="w-28 tabular-nums text-zinc-400">
                      {clock(Math.max(shot.start, start) - start)} à {clock(Math.min(shot.end, end) - start)}
                    </span>
                    <select className={field} value={override.mode ?? ""} onChange={(e) => update({ ...override, mode: (e.target.value || undefined) as FrameMode | undefined })}>
                      <option value="">Comme le clip</option>
                      {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                    <label className="flex items-center gap-2 text-zinc-400">
                      Gauche
                      <input type="range" min={0} max={1} step={0.01} value={override.x ?? 0.5} onChange={(e) => update({ ...override, x: Number(e.target.value) })} />
                      Droite
                    </label>
                    {override.x !== undefined && (
                      <button className={button} onClick={() => update({ ...override, x: undefined })}>Automatique</button>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        )}

        {source && !source.recorded && (
          <section className={card}>
            <TranscriptEditor words={source.words} start={start} end={end} settings={settings} onChange={set} />
          </section>
        )}

        <section className={`${card} flex flex-wrap items-center gap-3`}>
          {source || ready ? (
            <button className={primary} disabled={!ready && busy} onClick={onDownload}>
              {ready ? "Télécharger le MP4" : "Mettre à jour et télécharger"}
            </button>
          ) : (
            // Un lien ne donne pas le fichier : le bouton l'ouvre au lieu de rester grisé sans explication.
            <label className={`${primary} cursor-pointer focus-within:ring-2 ${busy ? "pointer-events-none opacity-40" : ""}`}>
              Ajouter la vidéo pour créer les MP4
              <input className="sr-only" type="file" accept="video/*,.mkv" disabled={busy}
                onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
            </label>
          )}
          {(!source || source.recorded) && !ready && onRecord && (
            <button className={button} disabled={busy} onClick={onRecord}>
              {source ? "Réenregistrer" : "Télécharger par enregistrement d'écran"}
            </button>
          )}
          <button className={button} disabled={!edit && !onSrt} onClick={edit ? srt : (onSrt ?? undefined)}>Télécharger le .srt</button>
          <button className={button} onClick={() => navigator.clipboard.writeText(description).then(() => setCopied(true))}>
            {copied ? "Copié" : "Copier accroche et description"}
          </button>
          {render && (
            <>
              <button className={button} onClick={stored}>Supprimer la copie en ligne ({megabytes(Number(render.size_bytes))})</button>
            </>
          )}
        </section>
        <p className="whitespace-pre-wrap text-sm text-zinc-400">{description}</p>
      </div>
    </div>
  );
}
