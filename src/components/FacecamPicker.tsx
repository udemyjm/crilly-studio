"use client";

import { useEffect, useRef, useState } from "react";
import { run } from "@/engine/client";
import type { Rect } from "@/lib/core/types";
import { button, isAbort } from "./ui";

/** Zone facecam tracée à la souris sur une image de la vidéo. */
export default function FacecamPicker({ file, time, value, onChange }: { file: Blob; time: number; value: Rect | null; onChange: (rect: Rect) => void }) {
  const [image, setImage] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ x0: number; y0: number; rect: Rect } | null>(null);
  const [message, setMessage] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let url = "";
    const controller = new AbortController();
    run("excerpt", { file, start: time, end: time + 0.2, times: [time] }, { signal: controller.signal }).then(
      ({ frames }) => {
        if (frames[0]) setImage((url = URL.createObjectURL(frames[0])));
      },
      (error) => !isAbort(error) && setMessage("Image indisponible."),
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, time]);

  const point = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const rect = draft?.rect ?? value;

  async function suggest() {
    setMessage("Recherche du visage…");
    const found = await run("facecam", { file }).catch(() => null);
    if (found) onChange(found);
    setMessage(found ? "" : "Aucun visage trouvé : trace la zone à la main.");
  }

  return (
    <div>
      <div
        ref={box}
        className="relative w-full max-w-md cursor-crosshair touch-none select-none overflow-hidden rounded-lg bg-zinc-900"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = point(e);
          setDraft({ x0: p.x, y0: p.y, rect: { x: p.x, y: p.y, w: 0, h: 0 } });
        }}
        onPointerMove={(e) => {
          if (!draft) return;
          const p = point(e);
          setDraft({ ...draft, rect: { x: Math.min(p.x, draft.x0), y: Math.min(p.y, draft.y0), w: Math.abs(p.x - draft.x0), h: Math.abs(p.y - draft.y0) } });
        }}
        onPointerUp={() => {
          if (draft && draft.rect.w > 0.04 && draft.rect.h > 0.04) onChange(draft.rect);
          setDraft(null);
        }}
      >
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- image locale générée dans le navigateur
          <img src={image} alt="Image de la vidéo" className="block w-full" draggable={false} />
        ) : (
          <div className="aspect-video" />
        )}
        {rect && (
          <div
            className="pointer-events-none absolute border-2 border-yellow-400 bg-yellow-400/10"
            style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}
          />
        )}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button className={button} onClick={suggest}>
          Proposer automatiquement
        </button>
        <span className="text-xs text-zinc-400">{message || "Ou trace la zone facecam sur l'image."}</span>
      </div>
    </div>
  );
}
