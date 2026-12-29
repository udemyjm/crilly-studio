"use client";

import { useEffect, useState, type ReactNode } from "react";
import { StepError } from "@/lib/api";

export const button = "rounded-lg border border-zinc-700 px-3 py-2 text-sm hover:border-zinc-400 disabled:opacity-40";
export const primary = "rounded-lg bg-yellow-400 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-yellow-300 disabled:opacity-40";
export const field = "rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-yellow-400";
export const card = "rounded-xl border border-zinc-800 bg-zinc-900/50 p-4";

export type Failure = { step: string; cause: string; action: string };

export function toFailure(step: string, error: unknown): Failure {
  if (error instanceof StepError) return error.failure;
  const cause = error instanceof Error ? error.message : String(error);
  return { step, cause, action: "Réessaie. Les étapes déjà faites sont conservées." };
}

export const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

export function ErrorBox({ failure, children }: { failure: Failure | null; children?: ReactNode }) {
  if (!failure) return null;
  return (
    <div role="alert" className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm">
      <p className="font-semibold text-red-300">{failure.step} : échec</p>
      <p className="mt-1 text-red-100">{failure.cause}</p>
      <p className="mt-1 text-zinc-300">{failure.action}</p>
      {children}
    </div>
  );
}

export function ProgressBar({ label, value, onCancel }: { label: string; value: number; onCancel?: () => void }) {
  // Certaines étapes sont une seule longue requête : le temps écoulé montre que ça travaille.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex items-center gap-3 text-sm" role="status">
      <div className="min-w-0 flex-1">
        <div className="flex justify-between text-zinc-300">
          <span>{label}</span>
          <span className="tabular-nums">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} · {Math.round(value * 100)} %
          </span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded bg-zinc-800">
          <div className="h-full bg-yellow-400 transition-[width] duration-500" style={{ width: `${value * 100}%` }} />
        </div>
      </div>
      {onCancel && (
        <button className={button} onClick={onCancel}>
          Annuler
        </button>
      )}
    </div>
  );
}

/** Barre discrète pour un travail en arrière-plan. */
export function MiniBar({ label, value, onCancel }: { label: string; value: number; onCancel: () => void }) {
  return (
    <div className="mt-2 text-xs text-zinc-400" role="status">
      <div className="flex justify-between gap-2">
        <span className="truncate">{label}</span>
        <span className="shrink-0 tabular-nums">
          {Math.round(value * 100)} %{" "}
          <button type="button" className="underline hover:text-zinc-100" onClick={onCancel}>
            Annuler
          </button>
        </span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded bg-zinc-800">
        <div className="h-full bg-yellow-400 transition-[width] duration-500" style={{ width: `${value * 100}%` }} />
      </div>
    </div>
  );
}

export const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} Mo`;
export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export const day = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

/** Origine du projet : lien YouTube (rouge) ou fichier importé. */
export function SourceIcon({ type }: { type: string }) {
  const youtube = type === "youtube";
  const label = youtube ? "Lien YouTube" : "Fichier importé";
  return (
    <svg role="img" aria-label={label} viewBox="0 0 24 24" className={`mr-2 inline-block h-4 w-4 shrink-0 align-[-2px] ${youtube ? "text-red-500" : "text-zinc-400"}`}>
      <title>{label}</title>
      {youtube ? (
        <path fill="currentColor" d="M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm7 3.5v7l6-3.500Z" fillRule="evenodd" />
      ) : (
        <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4" />
      )}
    </svg>
  );
}
