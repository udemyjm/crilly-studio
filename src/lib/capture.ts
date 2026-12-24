// Capture d'onglet en temps réel : lecteur YouTube + getDisplayMedia + Region Capture.
import { hideCaptions, type YouTubePlayer } from "./youtube";

type CropWindow = Window & { CropTarget?: { fromElement(element: Element): Promise<unknown> } };
type CroppableTrack = MediaStreamTrack & { cropTo?: (target: unknown) => Promise<void> };

export const PADDING = 3;

export function captureSupported(): boolean {
  if (typeof window === "undefined") return true; // rendu serveur : on ne sait pas encore
  return "CropTarget" in window && Boolean(navigator.mediaDevices?.getDisplayMedia);
}

const PLAYING = 1;
const ENDED = 0;

export type Shot = { blob: Blob; offset: number; end: number; width: number; height: number };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Une seule autorisation de partage, puis chaque passage est lu et enregistré à la suite. */
export async function captureRanges(
  player: YouTubePlayer,
  element: HTMLElement,
  ranges: { start: number; end: number }[],
  onShot: (index: number, shot: Shot) => Promise<void>,
  progress: (index: number, v: number) => void,
  signal: AbortSignal,
): Promise<void> {
  if (!captureSupported()) throw new Error("La capture demande Chrome, Edge ou Brave sur ordinateur.");
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 30 },
    audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    preferCurrentTab: true,
    selfBrowserSurface: "include",
  } as DisplayMediaStreamOptions);
  try {
    const track = stream.getVideoTracks()[0] as CroppableTrack;
    if (!stream.getAudioTracks().length) {
      throw new Error("Le son de l'onglet n'est pas partagé : coche « Partager aussi le son de l'onglet ».");
    }
    if (!track.cropTo) throw new Error("Choisis « Cet onglet » dans la fenêtre de partage.");
    await element.requestFullscreen();
    await track.cropTo(await (window as CropWindow).CropTarget!.fromElement(element));

    for (const [index, range] of ranges.entries()) {
      const from = Math.max(0, range.start - PADDING);
      const to = range.end + PADDING;
      // Premier lancement à blanc : le lecteur monte en qualité et charge ses sous-titres, qu'on coupe.
      player.seekTo(from, true);
      player.playVideo();
      await wait(index ? 800 : 2500);
      hideCaptions(player);
      player.seekTo(from, true);
      for (let i = 0; i < 150 && !(player.getPlayerState() === PLAYING && player.getCurrentTime() >= from - 0.5); i++) {
        await wait(100);
      }
      const offset = player.getCurrentTime();
      const mimeType = ["video/webm;codecs=vp9,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m))!;
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16_000_000, audioBitsPerSecond: 192_000 });
      const parts: Blob[] = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
      recorder.start(1000);

      const interrupted = await new Promise<string | null>((resolve) => {
        let stalled = 0;
        let last = offset;
        const timer = setInterval(() => {
          const now = player.getCurrentTime();
          stalled = now - last < 0.02 ? stalled + 1 : 0;
          last = now;
          progress(index, Math.min(1, Math.max(0, (now - offset) / (to - offset))));
          let reason: string | null | undefined;
          if (signal.aborted) reason = "Capture annulée.";
          else if (now >= to || player.getPlayerState() === ENDED) reason = null;
          else if (document.hidden) reason = "Changement d'onglet pendant la capture.";
          else if (track.readyState === "ended") reason = "Partage d'écran arrêté.";
          else if (stalled > 30) reason = "Lecture bloquée (publicité ou chargement).";
          if (reason === undefined) return;
          clearInterval(timer);
          resolve(reason);
        }, 100);
      });
      player.pauseVideo();
      recorder.stop();
      await stopped;
      if (interrupted) throw new Error(`${interrupted} Relance la capture : les clips déjà enregistrés sont gardés.`);
      const settings = track.getSettings();
      const blob = new Blob(parts, { type: "video/webm" });
      await onShot(index, { blob, offset, end: to, width: settings.width ?? 0, height: settings.height ?? 0 });
    }
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    if (document.fullscreenElement) await document.exitFullscreen();
  }
}
