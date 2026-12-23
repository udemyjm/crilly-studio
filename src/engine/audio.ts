import { AudioSample, AudioSampleSink, AudioSampleSource, BufferTarget, OggOutputFormat, Output, type InputAudioTrack } from "mediabunny";
import { shouldCloseChunk } from "@/lib/core/chunks";
import { fadeEdges } from "@/lib/core/loudness";
import { levelDb } from "@/lib/core/signals";
import type { Segment } from "@/lib/core/timeline";
import { LEVEL_STEP } from "@/lib/core/types";
import { openTracks, throwIfAborted } from "./media";
import type { AudioChunk } from "./protocol";

const RATE = 16000;
const BLOCK = Math.round(RATE * LEVEL_STEP);

function planes(sample: AudioSample): Float32Array[] {
  return Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
    const data = new Float32Array(sample.numberOfFrames);
    sample.copyTo(data, { planeIndex, format: "f32-planar" });
    return data;
  });
}

/** Mixe en mono 16 kHz (moyenne par fenêtre, suffisant pour la parole). */
class Resampler {
  private position = 0;
  private sum = 0;
  private count = 0;

  push(channels: Float32Array[], rate: number, out: (value: number) => void) {
    const step = RATE / rate;
    const frames = channels[0]?.length ?? 0;
    for (let i = 0; i < frames; i++) {
      let value = 0;
      for (const c of channels) value += c[i]!;
      this.sum += value / channels.length;
      this.count++;
      this.position += step;
      while (this.position >= 1) {
        out(this.count ? this.sum / this.count : 0);
        this.position -= 1;
        if (this.position < 1) {
          this.sum = 0;
          this.count = 0;
        }
      }
    }
  }
}

/** Encodeur Opus 32 kbit/s d'une tranche, alimenté bloc par bloc. */
async function opusWriter() {
  const target = new BufferTarget();
  const output = new Output({ format: new OggOutputFormat(), target });
  const source = new AudioSampleSource({ codec: "opus", bitrate: 32000 });
  output.addAudioTrack(source);
  await output.start();
  let frames = 0;
  return {
    get duration() {
      return frames / RATE;
    },
    async add(block: Float32Array<ArrayBuffer>) {
      const sample = new AudioSample({ data: block, format: "f32-planar", numberOfChannels: 1, sampleRate: RATE, timestamp: frames / RATE });
      frames += block.length;
      await source.add(sample);
      sample.close();
    },
    async finish() {
      await output.finalize();
      return new Blob([target.buffer!], { type: "audio/ogg" });
    },
  };
}

async function eachBlock(
  track: InputAudioTrack,
  start: number,
  end: number,
  signal: AbortSignal,
  onBlock: (block: Float32Array<ArrayBuffer>, time: number) => Promise<void>,
) {
  const resampler = new Resampler();
  let block = new Float32Array(BLOCK);
  let filled = 0;
  let emitted = 0;
  const ready: Float32Array<ArrayBuffer>[] = [];
  const sink = new AudioSampleSink(track);
  for await (const sample of sink.samples(start, end)) {
    throwIfAborted(signal);
    resampler.push(planes(sample), sample.sampleRate, (value) => {
      block[filled++] = value;
      if (filled === BLOCK) {
        ready.push(block);
        block = new Float32Array(BLOCK);
        filled = 0;
      }
    });
    sample.close();
    for (const next of ready.splice(0)) await onBlock(next, start + emitted++ * LEVEL_STEP);
  }
  if (filled) await onBlock(block.slice(0, filled), start + emitted * LEVEL_STEP);
}

export async function extractAudio(file: Blob, signal: AbortSignal, progress: (v: number) => void) {
  const { input, audio } = await openTracks(file);
  if (!audio) throw new Error("Cette vidéo n'a pas de piste audio : impossible de la transcrire.");
  const duration = await input.computeDuration();
  const chunks: AudioChunk[] = [];
  const levels: number[] = [];
  let writer = await opusWriter();
  let offset = 0;

  const close = async () => {
    const length = writer.duration;
    chunks.push({ offset, duration: length, blob: await writer.finish() });
    offset += length;
  };

  await eachBlock(audio, 0, duration, signal, async (block) => {
    levels.push(Math.round(levelDb(block) * 10) / 10);
    await writer.add(block);
    if (levels.length % 100 === 0) progress(Math.min(1, (levels.length * LEVEL_STEP) / duration));
    if (shouldCloseChunk(writer.duration, levels.slice(-4))) {
      await close();
      writer = await opusWriter();
    }
  });
  if (writer.duration > 0.5) await close();
  return { chunks, levels };
}

export async function excerptAudio(file: Blob, start: number, end: number, signal: AbortSignal): Promise<Blob | null> {
  const { audio } = await openTracks(file);
  if (!audio) return null;
  const writer = await opusWriter();
  await eachBlock(audio, start, end, signal, (block) => writer.add(block));
  return writer.finish();
}

/** Audio pleine qualité des passages conservés, bout à bout, avec fondus aux raccords. */
export async function decodeSegments(track: InputAudioTrack, segments: Segment[], signal: AbortSignal) {
  const rate = await track.getSampleRate();
  const count = Math.min(2, await track.getNumberOfChannels());
  const parts = segments.map((s) => Array.from({ length: count }, () => new Float32Array(Math.round((s.end - s.start) * rate))));
  const sink = new AudioSampleSink(track);

  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    const part = parts[index]!;
    for await (const sample of sink.samples(segment.start, segment.end)) {
      throwIfAborted(signal);
      const data = planes(sample);
      const offset = Math.round((sample.timestamp - segment.start) * rate);
      sample.close();
      part.forEach((channel, c) => {
        const source = data[Math.min(c, data.length - 1)]!;
        const from = Math.max(0, -offset);
        const to = Math.min(source.length, channel.length - offset);
        if (to > from) channel.set(source.subarray(from, to), offset + from);
      });
    }
    if (segments.length > 1) fadeEdges(part, rate);
  }

  const total = parts.reduce((n, p) => n + p[0]!.length, 0);
  const channels = Array.from({ length: count }, () => new Float32Array(total));
  let at = 0;
  for (const part of parts) {
    part.forEach((data, c) => channels[c]!.set(data, at));
    at += part[0]!.length;
  }
  return { channels, rate };
}
