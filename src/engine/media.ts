import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import type { MediaInfo } from "./protocol";

export function openInput(file: Blob) {
  return new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
}

export async function openTracks(file: Blob) {
  const input = openInput(file);
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  if (video && !(await video.canDecode())) {
    throw new Error("Ce codec vidéo n'est pas lisible par le navigateur. Convertis le fichier en MP4 H.264.");
  }
  if (audio && !(await audio.canDecode())) {
    throw new Error("Ce codec audio n'est pas lisible par le navigateur. Convertis le fichier en MP4 AAC.");
  }
  return { input, video, audio };
}

export async function probe(file: Blob): Promise<MediaInfo> {
  const { input, video, audio } = await openTracks(file);
  if (!video) throw new Error("Ce fichier ne contient pas de piste vidéo.");
  return {
    duration: await input.computeDuration(),
    width: await video.getDisplayWidth(),
    height: await video.getDisplayHeight(),
    hasAudio: audio !== null,
  };
}

export function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Annulé", "AbortError");
}
