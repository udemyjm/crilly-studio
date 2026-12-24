"use client";

import { useState } from "react";
import { isHesitation } from "@/lib/core/timeline";
import type { ClipSettings, Word } from "@/lib/core/types";
import { button, field } from "./ui";

/** Montage par le texte : retirer un mot coupe la vidéo, le corriger change le sous-titre. */
export default function TranscriptEditor({ words, start, end, settings, onChange }: {
  words: Word[];
  start: number;
  end: number;
  settings: ClipSettings;
  onChange: (patch: Partial<ClipSettings>) => void;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const inside = words.flatMap((w, i) => (w.end > start && w.start < end ? [{ w, i }] : []));
  const removed = new Set(settings.removed);

  const select = (i: number) => {
    setActive(i);
    setDraft(settings.edits[i] ?? words[i]!.word);
  };
  const save = () => {
    if (active === null) return;
    const edits = { ...settings.edits };
    if (draft.trim() && draft.trim() !== words[active]!.word) edits[active] = draft.trim();
    else delete edits[active];
    onChange({ edits });
    setActive(null);
  };
  const toggle = () => {
    if (active === null) return;
    onChange({ removed: removed.has(active) ? settings.removed.filter((i) => i !== active) : [...settings.removed, active] });
    setActive(null);
  };

  return (
    <div>
      <p className="max-h-56 overflow-y-auto rounded-lg bg-zinc-900 p-3 text-sm leading-7">
        {inside.map(({ w, i }) => (
          <button
            key={i}
            onClick={() => select(i)}
            className={[
              "mr-1 rounded px-1 hover:bg-zinc-700",
              removed.has(i) ? "text-zinc-600 line-through" : "",
              settings.trimSilences && isHesitation(w.word) ? "text-zinc-600" : "",
              settings.edits[i] ? "text-yellow-300" : "",
              active === i ? "bg-zinc-700" : "",
            ].join(" ")}
          >
            {settings.edits[i] ?? w.word}
          </button>
        ))}
      </p>
      {active !== null ? (
        <form
          className="mt-2 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input className={field} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Corriger le mot" />
          <button className={button}>Corriger</button>
          <button type="button" className={button} onClick={toggle}>
            {removed.has(active) ? "Remettre dans la vidéo" : "Retirer de la vidéo"}
          </button>
        </form>
      ) : (
        <p className="mt-2 text-xs text-zinc-500">Clique un mot pour le corriger ou le retirer de la vidéo.</p>
      )}
    </div>
  );
}
