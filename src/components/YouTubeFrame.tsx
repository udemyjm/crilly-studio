"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { drawOverlay, loadFonts, prepareCaptions } from "@/engine/draw";
import { post } from "@/lib/api";
import { HOOK_SECONDS, OUT_H, OUT_W, type ClipSettings, type Word } from "@/lib/core/types";
import { cachedStep, type ClipRow } from "@/lib/data";
import type { YouTubePlayer } from "@/lib/youtube";

type Props = {
  box: RefObject<HTMLDivElement | null>;
  player: RefObject<YouTubePlayer | null>;
  ready: boolean;
  url: string;
  /** Null avant l'analyse : le lecteur est alors montré en 16:9. */
  clip: ClipRow | null;
  settings: ClipSettings | null;
  /** Faux quand le lecteur est caché. */
  active: boolean;
};

type Scan = { words: Word[]; faces: { t: number; x: number }[] };

/** Aperçu immédiat d'un clip YouTube : le lecteur recadré en 9:16, en boucle entre début et fin. */
export default function YouTubeFrame({ box, player, ready, url, clip, settings, active }: Props) {
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [scan, setScan] = useState<{ key: string; data: Scan | null; error?: string } | null>(null);
  const start = clip?.start_s;
  const end = clip?.end_s;
  const cropped = clip !== null;
  const overlay = useRef<HTMLCanvasElement>(null);

  // Plage arrondie : un petit ajustement des coupes ne relance pas l'analyse.
  const from = start === undefined ? 0 : Math.max(0, Math.floor(start / 10) * 10);
  const to = end === undefined ? 0 : Math.ceil(end / 10) * 10;
  const projectId = clip?.project_id;
  const key = active && projectId && to > from && to - from <= 200 ? `preview:${from}:${to}` : null;

  useEffect(() => {
    if (!key || !projectId) return;
    const controller = new AbortController();
    // Court délai : on n'analyse pas chaque valeur tapée.
    const timer = setTimeout(() => {
      cachedStep(projectId, key, () => post<Scan>("/api/preview", { url, from, to }, controller.signal)).then(
        (data) => !controller.signal.aborted && setScan({ key, data }),
        (error) => !controller.signal.aborted && setScan({ key, data: null, error: error instanceof Error ? error.message : String(error) }),
      );
    }, 1200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, projectId, url, from, to]);

  const data = scan && scan.key === key ? scan.data : null;
  const failed = scan && scan.key === key ? scan.error : undefined;

  useEffect(() => {
    const current = player.current;
    if (!ready || !current || !active || start === undefined) return;
    current.seekTo(start, true);
    current.pauseVideo();
  }, [player, ready, active, clip?.id, start]);

  useEffect(() => {
    if (!ready || !active || start === undefined || end === undefined) return;
    const timer = setInterval(() => {
      const current = player.current;
      if (!current) return;
      const now = current.getCurrentTime();
      const isPlaying = current.getPlayerState() === 1;
      setPlaying(isPlaying);
      setTime(Math.round(now * 10) / 10);
      if (isPlaying && (now >= end || now < start - 1)) current.seekTo(start, true);
    }, 100);
    return () => clearInterval(timer);
  }, [player, ready, active, start, end]);

  // Redessiné à chaque réglage et au fil de la lecture.
  const now = Math.max(time, start ?? 0);
  const intro = now < (start ?? 0) + HOOK_SECONDS;
  const hook = intro && settings?.hookTitle ? (clip?.title ?? null) : null;
  const style = settings?.style;
  const position = settings?.position;
  const size = settings?.size;
  const groups = useMemo(
    () => (data && style ? prepareCaptions(data.words.filter((w) => w.end > (start ?? 0) && w.start < (end ?? 0)), style) : null),
    [data, style, start, end],
  );
  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      const context = overlay.current?.getContext("2d");
      if (!cancelled && context && style && position && size) drawOverlay(context, { style, position, size, hook }, groups, now);
    };
    loadFonts().then(draw, draw);
    return () => {
      cancelled = true;
    };
  }, [hook, style, position, size, groups, now, cropped, active]);

  // Recadrage : le lecteur 16:9 est 3,16 fois plus large que le cadre 9:16, on le fait glisser.
  const mode = settings?.mode;
  const face = data?.faces.filter((f) => f.t <= now).at(-1) ?? data?.faces[0];
  const x = mode === "face" && face ? face.x : 0.5;
  const left = Math.min(0, Math.max(-216, 50 - x * 316));
  const boxed = mode === "blur";

  const toggle = () => {
    const current = player.current;
    if (!current || start === undefined || end === undefined) return;
    if (current.getPlayerState() === 1) return current.pauseVideo();
    const at = current.getCurrentTime();
    if (at < start - 0.5 || at >= end) current.seekTo(start, true);
    current.playVideo();
  };

  return (
    <>
      <div className={`relative overflow-hidden rounded-xl bg-black ${cropped ? "aspect-[9/16]" : "aspect-video"}`}>
        <div
          ref={box}
          style={cropped && !boxed ? { left: `${left}%` } : undefined}
          className={!cropped ? "absolute inset-0" : boxed ? "absolute inset-x-0 top-1/2 aspect-video w-full -translate-y-1/2" : "absolute top-0 aspect-video h-full transition-[left] duration-300"}
        />
        {cropped && clip && (
          <button type="button" aria-label={playing ? "Pause" : "Lecture"} onClick={toggle} className="absolute inset-0">
            {active && <canvas ref={overlay} width={OUT_W} height={OUT_H} className="h-full w-full" />}
          </button>
        )}
      </div>
      {cropped && (
        <button type="button" onClick={toggle} disabled={!ready} className="mt-2 rounded-lg border border-zinc-700 px-3 py-2 text-sm">
          {playing ? "Pause" : "Lecture"}
        </button>
      )}
      {cropped && (
        <p className="mt-2 text-xs text-zinc-500" role={failed ? "alert" : undefined}>
          {failed
            ? `Sous-titres d'aperçu indisponibles : ${failed}`
            : data
              ? "Aperçu approximatif. « Deux personnes » et « Gaming » ne se voient qu'avec la vidéo ajoutée."
              : "Mini-analyse de l'extrait en cours…"}
        </p>
      )}
    </>
  );
}
