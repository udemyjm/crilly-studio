"use client";

import { useEffect, useRef, useState } from "react";
import { LEVEL_STEP } from "@/lib/core/types";

const PAD = 8;

/** Forme d'onde autour du clip ; on tire les bords pour régler début et fin à 0,1 s. */
export default function Waveform({ levels, start, end, onChange }: { levels: number[]; start: number; end: number; onChange: (start: number, end: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ edge: "start" | "end"; start: number; end: number; from: number; span: number } | null>(null);
  const length = levels.length * LEVEL_STEP;
  const from = drag?.from ?? Math.max(0, start - PAD);
  const span = drag?.span ?? Math.min(length, end + PAD) - from;
  const a = drag?.start ?? start;
  const b = drag?.end ?? end;

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const { width, height } = context.canvas;
    context.clearRect(0, 0, width, height);
    for (let x = 0; x < width; x += 3) {
      const t = from + (x / width) * span;
      const level = levels[Math.floor(t / LEVEL_STEP)] ?? -90;
      const h = Math.max(2, ((level + 60) / 60) * height);
      context.fillStyle = t >= a && t <= b ? "#facc15" : "#52525b";
      context.fillRect(x, (height - h) / 2, 2, h);
    }
    context.fillStyle = "#fff";
    for (const t of [a, b]) context.fillRect(((t - from) / span) * width - 2, 0, 4, height);
  }, [levels, from, span, a, b]);

  const timeAt = (clientX: number) => {
    const box = canvas.current!.getBoundingClientRect();
    return Math.round((from + ((clientX - box.left) / box.width) * span) * 10) / 10;
  };

  return (
    <canvas
      ref={canvas}
      width={900}
      height={90}
      aria-label="Forme d'onde : tire les bords pour ajuster"
      className="h-[90px] w-full cursor-ew-resize touch-none rounded-lg bg-zinc-900"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const t = timeAt(e.clientX);
        setDrag({ edge: Math.abs(t - start) < Math.abs(t - end) ? "start" : "end", start, end, from, span });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const t = Math.min(length, Math.max(0, timeAt(e.clientX)));
        setDrag(drag.edge === "start" ? { ...drag, start: Math.min(t, drag.end - 1) } : { ...drag, end: Math.max(t, drag.start + 1) });
      }}
      onPointerUp={() => {
        if (drag) onChange(drag.start, drag.end);
        setDrag(null);
      }}
    />
  );
}
