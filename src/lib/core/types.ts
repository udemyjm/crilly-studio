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
  hookTitle: boolean;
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
};

export const MIN_CLIP = 20;
export const MAX_CLIP = 65;
export const LEVEL_STEP = 0.1;
export const FPS = 30;
export const OUT_W = 1080;
export const OUT_H = 1920;
