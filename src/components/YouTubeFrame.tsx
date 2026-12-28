"use client";

import { useEffect, useState, type RefObject } from "react";
import { HOOK_SECONDS } from "@/lib/core/types";
import type { ClipRow } from "@/lib/data";
import type { YouTubePlayer } from "@/lib/youtube";

type Props = {
  box: RefObject<HTMLDivElement | null>;
  player: RefObject<YouTubePlayer | null>;
  ready: boolean;
  /** Null avant l'analyse : le lecteur est alors montré en 16:9. */
  clip: ClipRow | null;
  /** Le lecteur remplit alors la fenêtre : c'est lui qui est enregistré. */
  capturing: boolean;
  /** Faux quand le lecteur est caché ou occupé par une capture. */
  active: boolean;
};

/** Aperçu immédiat d'un clip YouTube : le lecteur recadré en 9:16, en boucle entre début et fin. */
export default function YouTubeFrame({ box, player, ready, clip, capturing, active }: Props) {
  const [playing, setPlaying] = useState(false);
  const [intro, setIntro] = useState(true);
  const start = clip?.start_s;
  const end = clip?.end_s;
  const cropped = clip !== null && !capturing;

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
      setIntro(now < start + HOOK_SECONDS);
      if (isPlaying && (now >= end || now < start - 1)) current.seekTo(start, true);
    }, 200);
    return () => clearInterval(timer);
  }, [player, ready, active, start, end]);

  const toggle = () => {
    const current = player.current;
    if (!current || start === undefined || end === undefined) return;
    if (current.getPlayerState() === 1) return current.pauseVideo();
    const now = current.getCurrentTime();
    if (now < start - 0.5 || now >= end) current.seekTo(start, true);
    current.playVideo();
  };

  return (
    <>
      <div className={`relative overflow-hidden rounded-xl bg-black ${cropped ? "aspect-[9/16]" : "aspect-video"}`}>
        {/* Décalage en `left` : le plein écran de la capture l'annule, contrairement à un `translate`. */}
        {capturing && <div className="fixed inset-0 z-40 bg-black" />}
        <div
          ref={box}
          className={
            capturing
              ? "fixed inset-0 z-50 m-auto h-[min(100vh,56.25vw)] w-[min(100vw,177.78vh)]"
              : cropped
                ? "absolute top-0 left-[-108%] aspect-video h-full"
                : "absolute inset-0"
          }
        />
        {/* Empêche la souris de faire réapparaître le titre et les boutons de YouTube pendant l'enregistrement. */}
        {capturing && <div className="fixed inset-0 z-[60] cursor-none" />}
        {cropped && clip && (
          <button type="button" aria-label={playing ? "Pause" : "Lecture"} onClick={toggle} className="absolute inset-0">
            {intro && (
              <span className="absolute inset-x-4 top-[12%] flex justify-center">
                <span className="rounded-lg bg-white px-2 py-1 text-sm font-bold text-zinc-950">{clip.title}</span>
              </span>
            )}
          </button>
        )}
      </div>
      {cropped && (
        <button type="button" onClick={toggle} disabled={!ready} className="mt-2 rounded-lg border border-zinc-700 px-3 py-2 text-sm">
          {playing ? "Pause" : "Lecture"}
        </button>
      )}
    </>
  );
}
