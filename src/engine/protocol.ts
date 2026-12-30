import type { Face, Sample } from "@/lib/core/framing";
import type { Shot } from "@/lib/core/framing";
import type { Segment } from "@/lib/core/timeline";
import type { CaptionPosition, CaptionStyle, FrameMode, Rect, ShotOverride, Word } from "@/lib/core/types";

export type MediaInfo = { duration: number; width: number; height: number; hasAudio: boolean };
export type AudioChunk = { offset: number; duration: number; blob: Blob };
export type Framing = { shots: Shot[]; faces: { t: number; faces: Face[] }[] };

export type RenderInput = {
  file: Blob;
  segments: Segment[];
  /** Mots de sous-titres en temps de sortie. */
  words: Word[];
  framing: Framing;
  mode: FrameMode;
  facecam: Rect | null;
  overrides: Record<string, ShotOverride>;
  style: CaptionStyle;
  position: CaptionPosition;
  size: number;
  hook: string | null;
  light?: boolean;
  blur?: number;
};

export type RenderResult = { blob: Blob; width: number; height: number; duration: number };

export type Requests = {
  probe: { in: { file: Blob }; out: MediaInfo };
  audio: { in: { file: Blob }; out: { chunks: AudioChunk[]; levels: number[] } };
  excerpt: { in: { file: Blob; start: number; end: number; times: number[] }; out: { audio: Blob | null; frames: Blob[] } };
  framing: { in: { file: Blob; start: number; end: number; facecam?: Rect | null }; out: Framing };
  facecam: { in: { file: Blob }; out: Rect | null };
  render: { in: RenderInput; out: RenderResult };
};

export type ToWorker =
  | { kind: "run"; id: number; type: keyof Requests; input: unknown }
  | { kind: "cancel"; id: number };

export type FromWorker =
  | { kind: "progress"; id: number; value: number }
  | { kind: "done"; id: number; output: unknown }
  | { kind: "error"; id: number; message: string; aborted: boolean };

export type { Sample };
