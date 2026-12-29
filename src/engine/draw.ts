// Dessin d'une image de sortie. Partagé par l'aperçu et l'export : ils sont donc identiques.
import { captionGroups, captionY, isKeyword, type CaptionGroup } from "@/lib/core/captions";
import { faceBand, layoutAt } from "@/lib/core/framing";
import { OUT_H, OUT_W, type CaptionPosition, type CaptionStyle, type FrameMode, type Rect, type ShotOverride, type Word } from "@/lib/core/types";
import type { Framing } from "./protocol";
import { HOOK_SECONDS } from "@/lib/core/types";

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const STYLES = {
  hormozi: { font: "Anton", size: 136, words: 3, upper: true },
  neon: { font: "CrillyHeavy", size: 92, words: 3, upper: true },
  minimal: { font: "Crilly", size: 62, words: 6, upper: false },
  karaoke: { font: "CrillyHeavy", size: 88, words: 4, upper: true },
} as const;

let fonts: Promise<unknown> | null = null;

export function loadFonts(): Promise<unknown> {
  const set = (typeof document === "undefined" ? (self as unknown as { fonts: FontFaceSet }).fonts : document.fonts);
  fonts ??= Promise.all(
    [
      ["Anton", "Anton-Regular"],
      ["Crilly", "CrillySans"],
      ["CrillyHeavy", "CrillySansHeavy"],
    ].map(async ([family, file]) => set.add(await new FontFace(family!, `url(/fonts/${file}.ttf)`).load())),
  );
  return fonts;
}

export type Scene = {
  framing: Framing;
  mode: FrameMode;
  facecam: Rect | null;
  overrides: Record<string, ShotOverride>;
  style: CaptionStyle;
  position: CaptionPosition;
  size: number;
  hook: string | null;
  words: Word[];
  blur?: number;
};

export function prepareCaptions(words: Word[], style: CaptionStyle): CaptionGroup[] {
  return style === "none" ? [] : captionGroups(words, STYLES[style].words);
}

const clean = (word: string, upper: boolean) => (upper ? word.toUpperCase().replace(/[.,;:]+$/, "") : word);

function wrap(context: Context, tokens: string[], max: number, space = context.measureText(" ").width): number[][] {
  const lines: number[][] = [[]];
  let width = 0;
  tokens.forEach((token, i) => {
    const w = context.measureText(token).width;
    if (lines[lines.length - 1]!.length && width + space + w > max) {
      lines.push([]);
      width = 0;
    }
    width += (width ? space : 0) + w;
    lines[lines.length - 1]!.push(i);
  });
  return lines;
}

function box(context: Context, x: number, y: number, w: number, h: number, radius: number, color: string) {
  context.fillStyle = color;
  context.beginPath();
  context.roundRect(x, y, w, h, radius);
  context.fill();
}

function drawCaption(context: Context, group: CaptionGroup, style: Exclude<CaptionStyle, "none">, t: number, y: number, scaling: number) {
  const spec = STYLES[style];
  let size: number = Math.round(spec.size * scaling);
  const tokens = group.words.map((w) => clean(w.word, spec.upper));
  context.font = `${size}px ${spec.font}`;
  const widest = Math.max(...tokens.map((token) => context.measureText(token).width));
  if (widest > 840) context.font = `${(size = Math.floor((size * 840) / widest))}px ${spec.font}`;

  let active = 0;
  group.words.forEach((w, i) => {
    if (t >= w.start) active = i;
  });
  // Le mot actif d'Hormozi grossit et son contour est épais : il faut plus d'air entre les mots.
  const space = context.measureText(" ").width * (style === "minimal" ? 1 : 1.25) + (style === "hormozi" ? size * 0.2 : 0);
  const lines = wrap(context, tokens, 900, space);
  const lineHeight = size * 1.18;
  const widths = lines.map((line) => line.reduce((sum, i) => sum + context.measureText(tokens[i]!).width, space * (line.length - 1)));
  const top = y - (lineHeight * lines.length) / 2;
  context.textBaseline = "middle";
  context.textAlign = "center";
  context.lineJoin = "round";

  if (style === "minimal") {
    const w = Math.max(...widths) + 64;
    box(context, (OUT_W - w) / 2, top - 18, w, lineHeight * lines.length + 36, 22, "rgba(10,10,12,0.72)");
  }

  lines.forEach((line, row) => {
    let x = (OUT_W - widths[row]!) / 2;
    const cy = top + lineHeight * (row + 0.5);
    for (const i of line) {
      const token = tokens[i]!;
      const w = context.measureText(token).width;
      const isActive = i === active && style !== "minimal";
      const age = Math.max(0, t - group.words[i]!.start);
      // Léger rebond à l'apparition du mot actif.
      const scale = isActive && style === "hormozi" ? 1.1 + 0.14 * Math.max(0, 1 - age / 0.12) : 1;
      const keyword = isKeyword(group.words[i]!.word);
      context.save();
      context.translate(x + w / 2, cy);
      context.scale(scale, scale);
      let fill = "#fff";
      if (style === "hormozi") {
        fill = isActive ? "#ffe600" : keyword ? "#4dff88" : "#fff";
        context.strokeStyle = "#000";
        context.lineWidth = 22;
        context.shadowColor = "rgba(0,0,0,0.55)";
        context.shadowOffsetY = 8;
        context.strokeText(token, 0, 0);
        context.shadowColor = "transparent";
      } else if (style === "neon") {
        const glow = isActive || keyword ? "#ff19e6" : "#00f0ff";
        context.shadowColor = glow;
        context.shadowBlur = 36;
        context.strokeStyle = glow;
        context.lineWidth = 9;
        context.strokeText(token, 0, 0);
        context.strokeText(token, 0, 0);
        context.shadowBlur = 0;
      } else if (style === "karaoke") {
        if (isActive) box(context, -w / 2 - 14, -size * 0.6, w + 28, size * 1.2, 18, "#8b46f6");
        else {
          context.strokeStyle = "#000";
          context.lineWidth = 14;
          context.strokeText(token, 0, 0);
        }
        fill = !isActive && keyword ? "#ffe600" : "#fff";
      }
      context.fillStyle = fill;
      context.fillText(token, 0, 0);
      context.restore();
      x += w + space;
    }
  });
}

function drawHook(context: Context, hook: string) {
  context.font = "56px CrillyHeavy";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const tokens = hook.split(/\s+/).filter(Boolean);
  const lines = wrap(context, tokens, 820).slice(0, 3);
  lines.forEach((line, row) => {
    const text = line.map((i) => tokens[i]).join(" ");
    const w = context.measureText(text).width + 48;
    const y = 250 + row * 82;
    box(context, (OUT_W - w) / 2, y - 42, w, 84, 16, "#fff");
    context.fillStyle = "#0a0a0c";
    context.fillText(text, OUT_W / 2, y + 2);
  });
}

/** Habillage seul, posé sur le lecteur YouTube. */
export function drawOverlay(
  context: Context,
  scene: Pick<Scene, "style" | "position" | "size" | "hook">,
  groups: CaptionGroup[] | null,
  time: number,
) {
  context.clearRect(0, 0, OUT_W, OUT_H);
  if (scene.hook) drawHook(context, scene.hook);
  if (scene.style === "none") return;
  const group = groups?.find((g) => time >= g.start && time < g.end);
  if (group) drawCaption(context, group, scene.style, time, captionY(scene.position, null), scene.size);
}

let small: OffscreenCanvas | null = null;

/** Fond flou : flouter une miniature puis l'agrandir coûte bien moins cher que flouter en 1080x1920. */
function drawBlurred(context: Context, image: CanvasImageSource, crop: readonly [number, number, number, number], dst: Rect, strength: number) {
  // La miniature rétrécit quand le flou augmente : l'effet se voit même sans filtre (Safari).
  const width = Math.round(135 * 2 ** (1 - strength));
  small ??= new OffscreenCanvas(width, 240);
  if (small.width !== width) {
    small.width = width;
    small.height = Math.round((width * 16) / 9);
  } else small.height = Math.round((width * 16) / 9);
  const thumb = small.getContext("2d")!;
  thumb.filter = `blur(${4 * strength}px) brightness(0.55)`;
  thumb.drawImage(image, ...crop, -30, -30, small.width + 60, small.height + 60);
  context.drawImage(small, dst.x, dst.y, dst.w, dst.h);
}

/** `t` : temps de sortie ; `sourceTime` : temps correspondant dans la source. */
export function drawFrame(
  context: Context,
  image: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  scene: Scene,
  groups: CaptionGroup[],
  t: number,
  sourceTime: number,
) {
  const layers = layoutAt({
    t: sourceTime,
    shots: scene.framing.shots,
    mode: scene.mode,
    facecam: scene.facecam,
    overrides: scene.overrides,
    faces: scene.framing.faces,
    sourceRatio: sourceWidth / sourceHeight,
  });
  context.fillStyle = "#000";
  context.fillRect(0, 0, OUT_W, OUT_H);
  context.imageSmoothingQuality = "high";
  for (const { src, dst, blur } of layers) {
    const crop = [src.x * sourceWidth, src.y * sourceHeight, src.w * sourceWidth, src.h * sourceHeight] as const;
    if (blur) drawBlurred(context, image, crop, dst, scene.blur ?? 1);
    else context.drawImage(image, ...crop, dst.x, dst.y, dst.w, dst.h);
  }

  if (scene.hook && t < HOOK_SECONDS) drawHook(context, scene.hook);

  const group = groups.find((g) => t >= g.start && t < g.end);
  if (group && scene.style !== "none") {
    const samples = scene.framing.faces;
    let near = samples[0];
    for (const sample of samples) {
      if (sample.t > (group.words[0] ? sourceTime : 0)) break;
      near = sample;
    }
    const band = near ? faceBand(layers, near.faces) : null;
    // En écran partagé, les sous-titres vont à la jonction des deux zones.
    const y = layers.length === 2 && !layers[0]!.blur && scene.position === "auto" ? layers[0]!.dst.h : captionY(scene.position, band);
    drawCaption(context, group, scene.style, t, y, scene.size);
  }
}
