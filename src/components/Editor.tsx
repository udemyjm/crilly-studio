"use client";

import { useEffect, useMemo, useState } from "react";
import type { Scene } from "@/engine/draw";
import type { Framing } from "@/engine/protocol";
import { buildSrt } from "@/lib/core/captions";
import { outputDuration } from "@/lib/core/timeline";
import type { CaptionPosition, CaptionStyle, ClipSettings, FrameMode } from "@/lib/core/types";
import { clipRange, framingFor, timeline, type ClipSource } from "@/lib/compose";
import { deleteRender, downloadUrl, type ClipRow, type RenderRow } from "@/lib/data";
import FacecamPicker from "./FacecamPicker";
import { MODES } from "./Home";
import Preview from "./Preview";
import TranscriptEditor from "./TranscriptEditor";
import { button, card, clock, ErrorBox, field, isAbort, megabytes, primary, ProgressBar, toFailure, type Failure } from "./ui";
import Waveform from "./Waveform";

const STYLES: [CaptionStyle, string][] = [
  ["hormozi", "Hormozi Bold"],
  ["neon", "Neon Cyber"],
  ["minimal", "Minimal Clean"],
  ["karaoke", "Karaoke Box"],
  ["none", "Aucun"],
];
const POSITIONS: [CaptionPosition, string][] = [
  ["auto", "Automatique (évite le visage)"],
  ["top", "Haut"],
  ["middle", "Milieu"],
  ["bottom", "Bas"],
];

type Props = {
  clip: ClipRow;
  source: ClipSource | null;
  /** Faux quand l'aperçu est affiché ailleurs (lecteur YouTube). */
  preview: boolean;
  settings: ClipSettings;
  render: RenderRow | null;
  busy: boolean;
  onChange: (patch: { start_s?: number; end_s?: number; settings?: ClipSettings }) => void;
  onGenerate: () => void;
  onDeleted: () => void;
};

export default function Editor({ clip, source, preview, settings, render, busy, onChange, onGenerate, onDeleted }: Props) {
  const [framing, setFraming] = useState<{ key: string; data: Framing } | null>(null);
  const [analysing, setAnalysing] = useState<number | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [copied, setCopied] = useState(false);
  const set = (patch: Partial<ClipSettings>) => onChange({ settings: { ...settings, ...patch } });
  const range = source ? clipRange(clip, source) : null;
  const start = range?.start ?? 0;
  const end = range?.end ?? 0;

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const request = framingFor(clip.project_id, source, start, end, setAnalysing, controller.signal);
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
  }, [clip.project_id, source, start, end]);

  // Les tableaux d'un réglage changent d'identité à chaque lecture : on compare leur contenu.
  const textKey = JSON.stringify([settings.removed, settings.edits, settings.trimSilences]);
  const edit = useMemo(
    () => (source ? timeline(source, start, end, settings) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, start, end, textKey],
  );
  const sceneKey = JSON.stringify([settings.mode, settings.facecam, settings.shots, settings.style, settings.position, settings.hookTitle]);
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
            hook: settings.hookTitle ? clip.title : null,
            words: edit.words,
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [framing, edit, sceneKey, clip.title],
  );

  const setRange = (a: number, b: number) => {
    const offset = source?.offset ?? 0;
    // Une capture ne couvre que le clip et sa marge : changer les temps demandera une nouvelle capture.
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

  async function stored(action: "download" | "delete") {
    if (!render) return;
    try {
      if (action === "download") window.location.assign(await downloadUrl(render.storage_path, "clip.mp4"));
      else if (confirm("Supprimer le MP4 enregistré en ligne ?")) {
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
        {analysing !== null && <div className="mt-2 max-w-[320px]"><ProgressBar label="Cadrage" value={analysing} /></div>}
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
          {source && <div className="mt-3"><Waveform levels={source.levels} start={start} end={end} onChange={setRange} /></div>}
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
              {STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-zinc-400">
            Position
            <select className={field} value={settings.position} onChange={(e) => set({ position: e.target.value as CaptionPosition })}>
              {POSITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.hookTitle} onChange={(e) => set({ hookTitle: e.target.checked })} /> Titre d&apos;accroche
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={settings.trimSilences} onChange={(e) => set({ trimSilences: e.target.checked })} /> Retirer silences et hésitations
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

        {source && (
          <section className={card}>
            <TranscriptEditor words={source.words} start={start} end={end} settings={settings} onChange={set} />
          </section>
        )}

        <section className={`${card} flex flex-wrap items-center gap-3`}>
          <button className={primary} disabled={busy || !source} onClick={onGenerate}>Générer le MP4</button>
          <button className={button} disabled={!edit} onClick={srt}>Télécharger le .srt</button>
          <button className={button} onClick={() => navigator.clipboard.writeText(description).then(() => setCopied(true))}>
            {copied ? "Copié" : "Copier accroche et description"}
          </button>
          {render && (
            <>
              <button className={button} onClick={() => stored("download")}>Télécharger ({megabytes(Number(render.size_bytes))})</button>
              <button className={button} onClick={() => stored("delete")}>Supprimer le MP4</button>
            </>
          )}
        </section>
        <p className="whitespace-pre-wrap text-sm text-zinc-400">{description}</p>
      </div>
    </div>
  );
}
