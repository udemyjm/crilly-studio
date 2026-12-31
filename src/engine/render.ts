import { registerAacEncoder } from "@mediabunny/aac-encoder";
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  canEncodeAudio,
  canEncodeVideo,
  type InputVideoTrack,
  Mp4OutputFormat,
  Output,
  VideoSampleSink,
} from "mediabunny";
import { normalizeLoudness } from "@/lib/core/loudness";
import { outputDuration, outputRate, toSourceTime } from "@/lib/core/timeline";
import { OUT_H, OUT_W } from "@/lib/core/types";
import { decodeSegments } from "./audio";
import { drawFrame, loadFonts, prepareCaptions } from "./draw";
import { openTracks, throwIfAborted } from "./media";
import type { RenderInput, RenderResult } from "./protocol";

const TARGET_BYTES = 46_000_000; // sous la limite de 50 Mo par fichier
const AUDIO_BITRATE = 192_000;

export function videoBitrate(duration: number): number {
  return Math.round(Math.min(10_000_000, (TARGET_BYTES * 8) / duration - AUDIO_BITRATE));
}

/** Images décodées, dans l'ordre demandé. Sans rotation à appliquer, on évite une copie intermédiaire. */
async function* decodedFrames(video: InputVideoTrack, times: number[], rotated: boolean) {
  if (rotated) {
    for await (const frame of new CanvasSink(video, { poolSize: 2 }).canvasesAtTimestamps(times)) yield frame?.canvas ?? null;
    return;
  }
  for await (const sample of new VideoSampleSink(video).samplesAtTimestamps(times)) {
    if (!sample) {
      yield null;
      continue;
    }
    // L'image doit être dessinée tout de suite : elle n'est valable que jusqu'à la suite.
    yield sample.toCanvasImageSource();
    sample.close();
  }
}

export async function renderClip(input: RenderInput, signal: AbortSignal, progress: (v: number) => void): Promise<RenderResult> {
  const duration = outputDuration(input.segments);
  if (duration < 1) throw new Error("L'extrait doit durer au moins une seconde.");
  if (duration > 180) throw new Error("L'extrait ne peut pas dépasser 3 minutes.");
  await loadFonts();
  const { video, audio } = await openTracks(input.file);
  if (!video) throw new Error("Ce fichier ne contient pas de piste vidéo.");
  const width = await video.getDisplayWidth();
  const height = await video.getDisplayHeight();
  const scale = input.light ? 2 / 3 : 1;
  const out = { width: OUT_W * scale, height: OUT_H * scale };
  const bitrate = Math.round(videoBitrate(duration) * (input.light ? 0.55 : 1));
  const fps = outputRate((await video.computePacketStats(120)).averagePacketRate);

  const options = { ...out, bitrate };
  const hardware = await canEncodeVideo("avc", { ...options, hardwareAcceleration: "prefer-hardware" });
  if (!hardware && !(await canEncodeVideo("avc", options))) {
    throw new Error("Ce navigateur ne sait pas encoder en H.264. Utilise Chrome, Edge ou Brave sur ordinateur.");
  }

  const canvas = new OffscreenCanvas(out.width, out.height);
  const context = canvas.getContext("2d", { alpha: false })!;
  context.scale(scale, scale);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const videoSource = new CanvasSource(canvas, {
    codec: "avc",
    bitrate,
    keyFrameInterval: 2,
    hardwareAcceleration: hardware ? "prefer-hardware" : "no-preference",
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource: AudioSampleSource | null = null;
  if (audio) {
    if (!(await canEncodeAudio("aac"))) registerAacEncoder();
    audioSource = new AudioSampleSource({ codec: "aac", bitrate: AUDIO_BITRATE });
    output.addAudioTrack(audioSource);
  }
  await output.start();

  try {
    if (audio && audioSource) {
      const { channels, rate } = await decodeSegments(audio, input.segments, signal);
      normalizeLoudness(channels, rate);
      // Par blocs d'une seconde pour limiter la mémoire côté encodeur.
      const frames = channels[0]!.length;
      for (let at = 0; at < frames; at += rate) {
        throwIfAborted(signal);
        const length = Math.min(rate, frames - at);
        const data = new Float32Array(length * channels.length);
        channels.forEach((c, i) => data.set(c.subarray(at, at + length), i * length));
        const sample = new AudioSample({ data, format: "f32-planar", numberOfChannels: channels.length, sampleRate: rate, timestamp: at / rate });
        await audioSource.add(sample);
        sample.close();
      }
    }
    progress(0.05);

    const total = Math.floor(duration * fps);
    const times = Array.from({ length: total }, (_, i) => toSourceTime(input.segments, i / fps));
    // Lecture un peu après le début de chaque image : pile sur la limite, les arrondis en répètent ou en sautent.
    const first = await video.getFirstTimestamp();
    const frames = decodedFrames(video, times.map((t) => Math.max(first, t + 0.4 / fps)), (await video.getRotation()) !== 0);
    const groups = prepareCaptions(input.words, input.style);
    const scene = { ...input };
    let index = 0;
    for await (const image of frames) {
      throwIfAborted(signal);
      const t = index / fps;
      if (image) drawFrame(context, image, width, height, scene, groups, t, times[index]!);
      await videoSource.add(t, 1 / fps);
      index++;
      if (index % 5 === 0) progress(0.05 + (0.93 * index) / total);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel();
    throw error;
  }
  progress(1);
  return { blob: new Blob([target.buffer!], { type: "video/mp4" }), ...out, duration };
}
