"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { drawFrame, loadFonts, prepareCaptions, type Scene } from "@/engine/draw";
import { outputDuration, toOutputTime, type Segment } from "@/lib/core/timeline";
import { OUT_H, OUT_W } from "@/lib/core/types";
import { button, clock } from "./ui";

/** Aperçu dessiné par la même fonction que l'export. */
export default function Preview({ file, segments, scene }: { file: Blob; segments: Segment[]; scene: Scene }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [safeZone, setSafeZone] = useState(false);
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const groups = useMemo(() => prepareCaptions(scene.words, scene.style), [scene.words, scene.style]);
  const duration = outputDuration(segments);
  const begin = segments[0]?.start ?? 0;

  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  useEffect(() => {
    if (video.current) video.current.currentTime = begin;
  }, [begin, url]);

  useEffect(() => {
    let frame = 0;
    let ready = false;
    loadFonts().then(() => (ready = true), () => (ready = true));
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const v = video.current;
      const context = canvas.current?.getContext("2d");
      if (!v || !context || !ready || v.readyState < 2 || !segments.length) return;
      let now = v.currentTime;
      const inside = segments.find((s) => now >= s.start - 0.05 && now < s.end);
      if (!inside && !v.seeking) {
        const next = segments.find((s) => s.start > now);
        if (next && now >= segments[0]!.start) v.currentTime = next.start;
        else {
          v.currentTime = segments[0]!.start;
          if (!next && !v.paused) v.pause();
        }
        now = v.currentTime;
      }
      const t = toOutputTime(segments, now);
      setTime(Math.round(t * 10) / 10);
      drawFrame(context, v, v.videoWidth, v.videoHeight, scene, groups, t, now);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [segments, scene, groups]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  return (
    <div className="w-full max-w-[320px]">
      <video ref={video} src={url} preload="auto" playsInline className="hidden" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <div className="relative overflow-hidden rounded-xl bg-black">
        <canvas ref={canvas} width={OUT_W} height={OUT_H} className="block aspect-[9/16] w-full" onClick={toggle} />
        {safeZone && (
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <div className="absolute inset-x-0 top-0 h-[11%] bg-red-500/30" />
            <div className="absolute inset-x-0 bottom-0 h-[20%] bg-red-500/30" />
            <div className="absolute bottom-[20%] right-0 top-[40%] w-[14%] bg-red-500/30" />
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <button className={button} onClick={toggle}>
          {playing ? "Pause" : "Lecture"}
        </button>
        <span className="text-xs tabular-nums text-zinc-400">
          {clock(time)} / {clock(duration)}
        </span>
        <label className="flex items-center gap-1 text-xs text-zinc-400">
          <input type="checkbox" checked={safeZone} onChange={(e) => setSafeZone(e.target.checked)} /> Safe Zone
        </label>
      </div>
    </div>
  );
}
