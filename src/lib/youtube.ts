export type YouTubePlayer = {
  getDuration(): number;
  getVideoData?(): { title?: string };
  getCurrentTime(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  getPlayerState(): number;
  setPlaybackQuality?(quality: string): void;
  unloadModule?(module: string): void;
  setOption?(module: string, option: string, value: unknown): void;
  destroy(): void;
};

type Api = { Player: new (element: HTMLElement, options: unknown) => YouTubePlayer };
declare global {
  interface Window {
    YT?: Api;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export function youtubeId(input: string): string | null {
  const match = input.trim().match(
    /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/))([\w-]{11})(?:[?&#/]|$)/,
  );
  return match?.[1] ?? null;
}

let api: Promise<Api> | null = null;

function loadApi(): Promise<Api> {
  api ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      api = null;
      reject(new Error("Lecteur YouTube inaccessible."));
    };
    document.head.append(script);
  });
  return api;
}

/** Coupe les sous-titres de YouTube (ceux incrustés dans l'image de la vidéo ne peuvent pas l'être). */
export function hideCaptions(player: YouTubePlayer) {
  try {
    for (const name of ["captions", "cc"]) {
      player.setOption?.(name, "track", {});
      player.unloadModule?.(name);
    }
  } catch {
    // Module absent : rien à couper.
  }
}

export async function createPlayer(element: HTMLElement, videoId: string): Promise<YouTubePlayer> {
  const YT = await loadApi();
  const mount = document.createElement("div");
  element.replaceChildren(mount);
  return new Promise((resolve, reject) => {
    const player = new YT.Player(mount, {
      videoId,
      width: "100%",
      height: "100%",
      playerVars: { controls: 0, rel: 0, modestbranding: 1, playsinline: 1, iv_load_policy: 3, disablekb: 1, origin: location.origin },
      events: {
        onReady: () => {
          hideCaptions(player);
          resolve(player);
        },
        // Le module de sous-titres se charge au lancement de la lecture : on le recoupe à chaque fois.
        onStateChange: () => hideCaptions(player),
        onApiChange: () => hideCaptions(player),
        onError: () => reject(new Error("YouTube refuse la lecture de cette vidéo hors de son site.")),
      },
    });
  });
}
