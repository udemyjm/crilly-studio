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
  /** Faux quand le lecteur est caché. */
  active: boolean;
};

/** Aperçu immédiat d'un clip YouTube : le lecteur recadré en 9:16, en boucle entre début et fin. */
export default function YouTubeFrame({ box, player, ready, clip, active }: Props) {
  const [playing, setPlaying] = useState(false);
  const [intro, setIntro] = useState(true);
  const start = clip?.start_s;
  const end = clip?.end_s;
  const cropped = clip !== null;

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
        <div ref={box} className={cropped ? "absolute top-0 left-[-108%] aspect-video h-full" : "absolute inset-0"} />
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
