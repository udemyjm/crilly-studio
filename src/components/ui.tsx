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
  new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris" });
