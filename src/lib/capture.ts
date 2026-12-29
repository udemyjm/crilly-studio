// Enregistrement d'un passage du lecteur YouTube : getDisplayMedia limité au lecteur (Region Capture).
import { hideCaptions, type YouTubePlayer } from "./youtube";

type CropWindow = Window & { CropTarget?: { fromElement(element: Element): Promise<unknown> } };
type RestrictWindow = Window & { RestrictionTarget?: { fromElement(element: Element): Promise<unknown> } };
type CroppableTrack = MediaStreamTrack & {
  cropTo?: (target: unknown) => Promise<void>;
  restrictTo?: (target: unknown) => Promise<void>;
};

/** Marge enregistrée autour du clip. */
const PADDING = 1;
/** Lecture non enregistrée avant le passage : le titre et les boutons de YouTube ont le temps de disparaître. */
const PREROLL = 8;

/** Chrome, Edge ou Brave sur ordinateur : ailleurs on ne peut pas limiter la capture au lecteur. */
export const captureSupported = () =>
  typeof window !== "undefined" && "CropTarget" in window && Boolean(navigator.mediaDevices?.getDisplayMedia);

/** Demande le partage de l'onglet. À appeler directement dans un clic : le navigateur l'exige. */
export async function openShare(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices
    .getDisplayMedia({
      video: { frameRate: 30 },
      audio: { suppressLocalAudioPlayback: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      preferCurrentTab: true,
      selfBrowserSurface: "include",
    } as DisplayMediaStreamOptions)
    .catch(() => {
      throw new Error("Partage refusé : il faut autoriser le partage de l'onglet.");
    });
  if (!stream.getAudioTracks().length || !(stream.getVideoTracks()[0] as CroppableTrack).cropTo) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("Choisis « Cet onglet » et coche « Partager aussi le son de l'onglet ».");
  }
  return stream;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function check(signal: AbortSignal, stream: MediaStream) {
  if (signal.aborted) throw new DOMException("Annulé", "AbortError");
  if (!stream.getVideoTracks().some((t) => t.readyState === "live")) throw new Error("Le partage de l'onglet a été arrêté.");
  if (document.hidden) throw new Error("Enregistrement interrompu : garde cet onglet au premier plan.");
}

/** Lit jusqu'à `target` ; échoue si la lecture n'avance plus. */
async function playUntil(player: YouTubePlayer, target: number, check: () => void, progress: (now: number) => void) {
  let last = -1;
  for (let idle = 0; idle < 100; ) {
    check();
    const now = player.getCurrentTime();
    if (player.getPlayerState() === 0 || now >= target) return;
    idle = now > last + 0.02 ? 0 : idle + 1;
    last = now;
    progress(now);
    await wait(100);
  }
  throw new Error("La vidéo ne se lit pas (publicité ou chargement). Réessaie.");
}

/** Enregistre `range` dans `element`. `offset` : temps de la vidéo au début de l'enregistrement. */
export async function captureRange(
  stream: MediaStream,
  player: YouTubePlayer,
  element: HTMLElement,
  range: { start: number; end: number },
  progress: (v: number) => void,
  signal: AbortSignal,
  /** Appelé si le lecteur peut être masqué sans que le masque soit filmé (Chrome et Edge récents). */
  onHideable: () => void,
): Promise<{ blob: Blob; offset: number }> {
  const alive = () => check(signal, stream);
  try {
    const track = stream.getVideoTracks()[0] as CroppableTrack;
    const restriction = (window as RestrictWindow).RestrictionTarget;
    const hidden = restriction && track.restrictTo
      ? await restriction.fromElement(element).then((target) => track.restrictTo!(target)).then(() => true, () => false)
      : false;
    if (hidden) onHideable();
    else await track.cropTo!(await (window as CropWindow).CropTarget!.fromElement(element));
    const from = Math.max(0, range.start - PADDING);
    const to = range.end + PADDING;
    const lead = Math.max(0, from - PREROLL);
    player.seekTo(lead, true);
    player.playVideo();
    await wait(1000);
    hideCaptions(player);
    if (from - lead >= PREROLL - 1) await playUntil(player, from, alive, () => {});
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
    try {
      await playUntil(player, to, alive, (now) => progress(Math.max(0, (now - offset) / (to - offset))));
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
      await stopped;
    }
    return { blob: new Blob(parts, { type: "video/webm" }), offset };
  } finally {
    player.pauseVideo();
    stream.getTracks().forEach((t) => t.stop());
  }
}
