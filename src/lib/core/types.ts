export type Word = { word: string; start: number; end: number };

export type Candidate = {
  title: string;
  description: string;
  reason: string;
  score: number;
  start: number;
  end: number;
};

export type ContentKind = "youtube" | "gaming";
export type FrameMode = "face" | "gaming" | "center" | "blur" | "split";
export type CaptionStyle = "hormozi" | "neon" | "minimal" | "karaoke" | "none";
export type CaptionPosition = "auto" | "top" | "middle" | "bottom";

/** Zone normalisée (0 à 1) dans l'image source. */
export type Rect = { x: number; y: number; w: number; h: number };

export type ShotOverride = { mode?: FrameMode; x?: number };

export type ClipSettings = {
  mode: FrameMode;
  facecam: Rect | null;
  style: CaptionStyle;
  position: CaptionPosition;
  /** Taille des sous-titres (1 = normale). */
  size: number;
  hookTitle: boolean;
  /** Export en 720x1280, nettement plus rapide à encoder. Absent : 1080x1920. */
  light?: boolean;
  /** Force du fond flou, de 0 à 3 (1 par défaut). */
  blur?: number;
  trimSilences: boolean;
  /** Indices (dans la transcription) des mots retirés de la vidéo. */
  removed: number[];
  /** Corrections de texte des sous-titres, par indice de mot. */
  edits: Record<string, string>;
  /** Corrections de cadrage, par numéro de plan. */
  shots: Record<string, ShotOverride>;
};

export const DEFAULT_SETTINGS: ClipSettings = {
  mode: "face",
  facecam: null,
  style: "hormozi",
  position: "auto",
  size: 1,
  hookTitle: true,
  trimSilences: true,
  removed: [],
  edits: {},
  shots: {},
};

export type ProjectOptions = {
  count: number;
  language: string;
  content: ContentKind;
  mode: FrameMode;
  minClip?: number;
  maxClip?: number;
  style?: CaptionStyle;
  size?: number;
};

export const CAPTION_SIZE = { min: 0.6, max: 1.4, step: 0.1 };

export const MIN_CLIP = 20;
export const MAX_CLIP = 65;
export const CLIP_FLOOR = 10;
export const CLIP_CEILING = 180;

export type ClipLength = { min: number; max: number };

/** Durée d'affichage du titre d'accroche, dans le MP4 comme dans les aperçus. */
export const HOOK_SECONDS = 3;

/** « Durée automatique » : plage large, l'IA choisit pour chaque moment. */
export const AUTO_LENGTH: ClipLength = { min: 15, max: 90 };
export const DEFAULT_LENGTH: ClipLength = { min: MIN_CLIP, max: MAX_CLIP };

/** Durée demandée, ramenée entre 10 et 180 s avec au moins 5 s d'écart. */
export function clipLength(options: { minClip?: number; maxClip?: number }): ClipLength {
  const min = Math.round(Math.min(CLIP_CEILING - 5, Math.max(CLIP_FLOOR, options.minClip || MIN_CLIP)));
  const max = Math.round(Math.min(CLIP_CEILING, Math.max(min + 5, options.maxClip || MAX_CLIP)));
  return { min, max };
}
export const LEVEL_STEP = 0.1;
export const FPS = 30;
export const OUT_W = 1080;
export const OUT_H = 1920;
