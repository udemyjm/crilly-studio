import { CanvasSink } from "mediabunny";
import { buildShots, suggestFacecam, type Face, type Sample } from "@/lib/core/framing";
import { OUT_H, OUT_W, type Rect } from "@/lib/core/types";
import { createDetector } from "./faces";
import { openTracks, throwIfAborted } from "./media";
import type { Framing } from "./protocol";

const SAMPLE_FPS = 4;
const WIDTH = 960;

let detector: ReturnType<typeof createDetector> | null = null;
const getDetector = () => (detector ??= createDetector());

/** Miniature en niveaux de gris servant à repérer les changements de plan. */
function thumbnail(context: OffscreenCanvasRenderingContext2D, image: CanvasImageSource): Float32Array {
  context.drawImage(image, 0, 0, 32, 18);
  const { data } = context.getImageData(0, 0, 32, 18);
  return Float32Array.from({ length: 32 * 18 }, (_, i) => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 765);
}

async function videoSink(file: Blob, width: number) {
  const { input, video } = await openTracks(file);
  if (!video) throw new Error("Ce fichier ne contient pas de piste vidéo.");
  const sourceWidth = await video.getDisplayWidth();
  const sourceHeight = await video.getDisplayHeight();
  const w = Math.min(width, sourceWidth);
  const h = Math.round((sourceHeight * w) / sourceWidth);
  const sink = new CanvasSink(video, { width: w, height: h, fit: "fill", poolSize: 2 });
  return { input, sink, width: w, height: h, ratio: sourceWidth / sourceHeight };
}

export async function analyzeFraming(
  file: Blob,
  start: number,
  end: number,
  signal: AbortSignal,
  progress: (v: number) => void,
  facecam?: Rect | null,
): Promise<Framing> {
  const detect = await getDetector();
  const { sink, width, height, ratio } = await videoSink(file, WIDTH);
  const times = Array.from({ length: Math.max(1, Math.ceil((end - start) * SAMPLE_FPS)) }, (_, i) => start + i / SAMPLE_FPS);
  const small = new OffscreenCanvas(32, 18).getContext("2d", { willReadFrequently: true })!;
  const samples: Sample[] = [];
  let previous: Float32Array | null = null;
  let index = 0;
  // Un visage de facecam est minuscule dans l'image entière : on l'agrandit pour le détecter.
  const zoom = facecam ? new OffscreenCanvas(Math.max(1, Math.round(facecam.w * width)), Math.max(1, Math.round(facecam.h * height))) : null;
  const inZone: Face[][] = [];
  for await (const frame of sink.canvasesAtTimestamps(times)) {
    throwIfAborted(signal);
    const t = times[index++]!;
    if (!frame) continue;
    const thumb = thumbnail(small, frame.canvas);
    let change = 0;
    if (previous) for (let i = 0; i < thumb.length; i++) change += Math.abs(thumb[i]! - previous[i]!) / thumb.length;
    previous = thumb;
    samples.push({ t, faces: await detect(frame.canvas, width, height), change });
    if (zoom && facecam) {
      zoom.getContext("2d")!.drawImage(frame.canvas, facecam.x * width, facecam.y * height, zoom.width, zoom.height, 0, 0, zoom.width, zoom.height);
      const found = await detect(zoom, zoom.width, zoom.height);
      inZone.push(found.map((f) => ({ ...f, x: facecam.x + f.x * facecam.w, y: facecam.y + f.y * facecam.h, w: f.w * facecam.w, h: f.h * facecam.h })));
    }
    progress(index / times.length);
  }
  const cropFraction = Math.min(1, OUT_W / OUT_H / ratio);
  return { shots: buildShots(samples, start, end, cropFraction), faces: samples.map(({ t, faces }, i) => ({ t, faces: [...(inZone[i] ?? []), ...faces] })) };
}

export async function findFacecam(file: Blob, signal: AbortSignal) {
  const detect = await getDetector();
  const { input, sink, width, height, ratio } = await videoSink(file, WIDTH);
  const duration = await input.computeDuration();
  const times = Array.from({ length: 12 }, (_, i) => ((i + 1) * duration) / 13);
  const found: Face[][] = [];
  for await (const frame of sink.canvasesAtTimestamps(times)) {
    throwIfAborted(signal);
    if (frame) found.push(await detect(frame.canvas, width, height));
  }
  return suggestFacecam(found, ratio);
}

export async function grabFrames(file: Blob, times: number[], signal: AbortSignal): Promise<Blob[]> {
  const { sink } = await videoSink(file, 384);
  const frames: Blob[] = [];
  for await (const frame of sink.canvasesAtTimestamps(times)) {
    throwIfAborted(signal);
    if (!frame) continue;
    frames.push(await (frame.canvas as OffscreenCanvas).convertToBlob({ type: "image/jpeg", quality: 0.6 }));
  }
  return frames;
}
