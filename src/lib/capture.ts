// Capture d'onglet en temps réel : lecteur YouTube + getDisplayMedia + Region Capture.
import { hideCaptions, type YouTubePlayer } from "./youtube";

type CropWindow = Window & { CropTarget?: { fromElement(element: Element): Promise<unknown> } };
type CroppableTrack = MediaStreamTrack & { cropTo?: (target: unknown) => Promise<void> };

/** Marge enregistrée autour du clip, pour pouvoir ajuster les coupes. */
export const PADDING = 2;
/** Lecture non enregistrée avant chaque clip : le titre et les boutons de YouTube ont le temps de disparaître. */
export const PREROLL = 8;

export function captureSupported(): boolean {
  if (typeof window === "undefined") return true; // rendu serveur : on ne sait pas encore
  return "CropTarget" in window && Boolean(navigator.mediaDevices?.getDisplayMedia);
}

const ENDED = 0;

let shared: MediaStream | null = null;

const live = (stream: MediaStream | null) => Boolean(stream?.getVideoTracks().some((t) => t.readyState === "live"));

/** Demande le partage de l'onglet. À appeler directement dans un clic : le navigateur l'exige. */
export async function openShare(): Promise<void> {
  if (!captureSupported()) throw new Error("La capture demande Chrome, Edge ou Brave sur ordinateur.");
  if (live(shared)) return;
  const stream = await navigator.mediaDevices
    .getDisplayMedia({
      video: { frameRate: 30 },
      audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: true,
      selfBrowserSurface: "include",
    } as DisplayMediaStreamOptions)
    .catch(() => {
      throw new Error("Partage refusé : il faut autoriser le partage de l'onglet pour enregistrer les clips.");
    });
  if (!stream.getAudioTracks().length || !(stream.getVideoTracks()[0] as CroppableTrack).cropTo) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("Choisis « Cet onglet » et coche « Partager aussi le son de l'onglet ».");
  }
  shared = stream;
}

export const shareOpen = () => live(shared);

export function closeShare() {
  shared?.getTracks().forEach((t) => t.stop());
  shared = null;
}

export type Shot = { blob: Blob; offset: number; end: number; width: number; height: number };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function aborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Annulé", "AbortError");
}

/** Lit jusqu'à `target` ; échoue si la lecture n'avance plus. */
async function playUntil(player: YouTubePlayer, target: number, signal: AbortSignal) {
  let last = -1;
  for (let idle = 0; idle < 200; ) {
    aborted(signal);
    const now = player.getCurrentTime();
    if (player.getPlayerState() === ENDED || now >= target) return;
    idle = now > last + 0.02 ? 0 : idle + 1;
    last = now;
    await wait(100);
  }
  throw new Error("La vidéo ne se lit pas (publicité ou chargement). Relance la génération.");
}

/** Enregistre un passage ; renvoie null s'il faut recommencer (onglet masqué, lecture bloquée). */
async function record(
  player: YouTubePlayer,
  stream: MediaStream,
  range: { start: number; end: number },
  progress: (v: number) => void,
  signal: AbortSignal,
): Promise<Shot | null> {
  const from = Math.max(0, range.start - PADDING);
  const to = range.end + PADDING;
  // Lecture à blanc : qualité maximale chargée, sous-titres coupés, habillage disparu.
  const lead = Math.max(0, from - PREROLL);
  player.seekTo(lead, true);
  player.playVideo();
  await wait(1000);
  hideCaptions(player);
  if (from - lead >= PREROLL - 1) await playUntil(player, from, signal);
  else {
    // Tout début de vidéo : pas de place avant, on lit un peu puis on revient.
    await wait(5000);
    player.seekTo(from, true);
    await wait(300);
  }
  const offset = player.getCurrentTime();
  const mimeType = ["video/webm;codecs=vp9,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m))!;
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16_000_000, audioBitsPerSecond: 192_000 });
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => parts.push(e.data);
  const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
  recorder.start(1000);

  const outcome = await new Promise<"done" | "retry" | "abort" | "unshared">((resolve) => {
    let stalled = 0;
    let last = offset;
    const timer = setInterval(() => {
      const now = player.getCurrentTime();
      stalled = now - last < 0.02 ? stalled + 1 : 0;
      last = now;
      progress(Math.min(1, Math.max(0, (now - offset) / (to - offset))));
      let result: "done" | "retry" | "abort" | "unshared" | undefined;
      if (signal.aborted) result = "abort";
      else if (!live(stream)) result = "unshared";
      else if (now >= to || player.getPlayerState() === ENDED) result = "done";
      else if (document.hidden || stalled > 40) result = "retry";
      if (!result) return;
      clearInterval(timer);
      resolve(result);
    }, 100);
  });
  player.pauseVideo();
  recorder.stop();
  await stopped;
  aborted(signal);
  if (outcome === "unshared") throw new Error("Le partage de l'onglet a été arrêté.");
  if (outcome === "retry") return null;
  const settings = stream.getVideoTracks()[0]!.getSettings();
  return { blob: new Blob(parts, { type: "video/webm" }), offset, end: to, width: settings.width ?? 0, height: settings.height ?? 0 };
}

/** Lit et enregistre chaque passage à la suite, sur le partage déjà autorisé. */
export async function captureRanges(
  player: YouTubePlayer,
  element: HTMLElement,
  ranges: { start: number; end: number }[],
  onShot: (index: number, shot: Shot) => Promise<void>,
  progress: (index: number, v: number) => void,
  signal: AbortSignal,
): Promise<void> {
  const stream = shared;
  if (!stream || !live(stream)) throw new Error("Le partage de l'onglet n'est plus actif. Clique à nouveau sur Générer.");
  try {
    // Le plein écran n'est permis que juste après un clic ; sinon le lecteur remplit déjà la fenêtre.
    await element.requestFullscreen().catch(() => {});
    await (stream.getVideoTracks()[0] as CroppableTrack).cropTo!(await (window as CropWindow).CropTarget!.fromElement(element));
    for (const [index, range] of ranges.entries()) {
      for (let attempt = 1; ; attempt++) {
        // Onglet en arrière-plan : on attend qu'il revienne plutôt que d'échouer.
        while (document.hidden) {
          aborted(signal);
          await wait(500);
        }
        const shot = await record(player, stream, range, (v) => progress(index, v), signal);
        if (shot) {
          await onShot(index, shot);
          break;
        }
        if (attempt >= 3) throw new Error("Enregistrement interrompu trois fois. Garde cet onglet au premier plan.");
      }
    }
  } finally {
    closeShare();
    if (document.fullscreenElement) await document.exitFullscreen();
  }
}
