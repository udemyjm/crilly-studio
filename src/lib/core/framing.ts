import { OUT_H, OUT_W, type FrameMode, type Rect, type ShotOverride } from "./types";

/** Visage détecté, coordonnées normalisées. */
export type Face = Rect & { score: number };
export type Sample = { t: number; faces: Face[]; /** Différence d'image avec l'échantillon précédent (0 à 1). */ change: number };

export type Shot = {
  start: number;
  end: number;
  /** Centre horizontal suivi à chaque échantillon. */
  path: { t: number; x: number }[];
  /** Centres de deux personnes stables dans le plan, de gauche à droite. */
  pair: [Face, Face] | null;
};

const CUT_THRESHOLD = 0.16;
const center = (f: Rect) => f.x + f.w / 2;
const weight = (f: Face) => f.w * f.h * f.score;

export function iou(a: Rect, b: Rect): number {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (x * y) / (a.w * a.h + b.w * b.h - x * y || 1);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

function medianFace(faces: Face[]): Face {
  return {
    x: median(faces.map((f) => f.x)),
    y: median(faces.map((f) => f.y)),
    w: median(faces.map((f) => f.w)),
    h: median(faces.map((f) => f.h)),
    score: median(faces.map((f) => f.score)),
  };
}

function findPair(samples: Sample[]): [Face, Face] | null {
  const left: Face[] = [];
  const right: Face[] = [];
  for (const { faces } of samples) {
    const [a, b] = [...faces].sort((x, y) => weight(y) - weight(x));
    if (!a || !b || weight(b) < weight(a) * 0.35 || Math.abs(center(a) - center(b)) < 0.25) continue;
    const [l, r] = center(a) < center(b) ? [a, b] : [b, a];
    left.push(l);
    right.push(r);
  }
  return left.length >= samples.length * 0.6 ? [medianFace(left), medianFace(right)] : null;
}

/** Visage suivi à chaque échantillon : on reste sur la même personne sauf visage nettement plus grand. */
function targets(samples: Sample[]): (number | null)[] {
  let current: number | null = null;
  let missing = 0;
  return samples.map(({ faces }) => {
    if (!faces.length) {
      missing++;
      return null;
    }
    let best = faces.reduce((a, b) => (weight(b) > weight(a) ? b : a));
    const near: Face[] = current === null ? [] : faces.filter((f) => Math.abs(center(f) - current!) < 0.12);
    if (near.length) {
      const same = near.reduce((a, b) => (weight(b) > weight(a) ? b : a));
      if (weight(best) < weight(same) * 1.8) best = same;
    } else if (current !== null && missing < 4) {
      missing++;
      return null;
    }
    current = center(best);
    missing = 0;
    return current;
  });
}

/** Lissage avec zone morte. `cropFraction` : largeur du recadrage sur celle de la source. */
function smooth(values: (number | null)[], cropFraction: number): number[] {
  let goal = values.find((v) => v !== null) ?? 0.5;
  const goals: number[] = [];
  const jumps = [0];
  values.forEach((value, i) => {
    if (value !== null) {
      if (Math.abs(value - goal) > cropFraction * 0.6) {
        goal = value;
        if (i) jumps.push(i);
      } else if (Math.abs(value - goal) > cropFraction * 0.12) goal = value;
    }
    goals.push(goal);
  });
  // L'analyse précède le rendu : lisser à l'aller puis au retour évite que la caméra traîne derrière la personne.
  jumps.forEach((from, k) => {
    const to = jumps[k + 1] ?? goals.length;
    for (let i = from + 1; i < to; i++) goals[i] = goals[i - 1]! + 0.5 * (goals[i]! - goals[i - 1]!);
    for (let i = to - 2; i >= from; i--) goals[i] = goals[i + 1]! + 0.5 * (goals[i]! - goals[i + 1]!);
  });
  return goals;
}

/** Découpe les échantillons en plans (changement brutal d'image) et calcule un cadrage par plan. */
export function buildShots(samples: Sample[], start: number, end: number, cropFraction: number): Shot[] {
  const groups: Sample[][] = [];
  for (const sample of samples) {
    const group = groups[groups.length - 1];
    if (!group || (sample.change > CUT_THRESHOLD && sample.t - group[0]!.t > 0.6)) groups.push([sample]);
    else group.push(sample);
  }
  if (!groups.length) return [{ start, end, path: [{ t: start, x: 0.5 }], pair: null }];
  return groups.map((group, i) => {
    const path = smooth(targets(group), cropFraction);
    return {
      start: i === 0 ? start : group[0]!.t,
      end: i + 1 < groups.length ? groups[i + 1]![0]!.t : end,
      path: group.map((s, k) => ({ t: s.t, x: path[k]! })),
      pair: findPair(group),
    };
  });
}

export function shotIndex(shots: Shot[], t: number): number {
  for (let i = shots.length - 1; i >= 0; i--) if (t >= shots[i]!.start) return i;
  return 0;
}

function pathAt(shot: Shot, t: number): number {
  const path = shot.path;
  const next = path.findIndex((p) => p.t > t);
  if (next === 0) return path[0]!.x;
  if (next < 0) return path[path.length - 1]!.x;
  const a = path[next - 1]!;
  const b = path[next]!;
  return a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t || 1);
}

/** Zone de la source (normalisée) à dessiner dans une zone de sortie (pixels). */
export type Layer = { src: Rect; dst: Rect; blur?: boolean };

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** Plus grande zone de la source au format `dst`, centrée autant que possible sur (cx, cy). */
export function cover(sourceRatio: number, dst: Rect, cx = 0.5, cy = 0.5, zoom = 1): Rect {
  const ratio = dst.w / dst.h / sourceRatio; // rapport largeur/hauteur en coordonnées normalisées
  let w = Math.min(1, ratio);
  let h = w / ratio;
  w /= zoom;
  h /= zoom;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}

/** Recadre à l'intérieur d'une zone donnée au format de la destination. */
function coverWithin(sourceRatio: number, area: Rect, dst: Rect): Rect {
  const inner = cover((sourceRatio * area.w) / area.h, dst);
  return { x: area.x + inner.x * area.w, y: area.y + inner.y * area.h, w: inner.w * area.w, h: inner.h * area.h };
}

const FULL: Rect = { x: 0, y: 0, w: OUT_W, h: OUT_H };
export const CAM_HEIGHT = 672; // 35 % du haut

export type LayoutInput = {
  t: number;
  shots: Shot[];
  mode: FrameMode;
  facecam: Rect | null;
  overrides: Record<string, ShotOverride>;
  sourceRatio: number;
  /** Visages détectés au fil du temps, pour les suivre dans la facecam et l'écran partagé. */
  faces?: { t: number; faces: Face[] }[];
};

const inside = (f: Face, area: Rect) =>
  center(f) >= area.x && center(f) <= area.x + area.w && f.y + f.h / 2 >= area.y && f.y + f.h / 2 <= area.y + area.h;

/** Centre du visage proche de `area`, moyenné autour de `t` (sans retard). Null s'il n'y en a pas. */
function track(samples: LayoutInput["faces"], t: number, area: Rect): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  let total = 0;
  for (const sample of samples ?? []) {
    const gap = Math.abs(sample.t - t);
    if (gap >= 1) continue;
    const face = sample.faces.find((f) => inside(f, area));
    if (!face) continue;
    const weightOf = 1 - gap;
    x += center(face) * weightOf;
    y += (face.y + face.h / 2) * weightOf;
    total += weightOf;
  }
  if (total) return { x: x / total, y: y / total };
  // Visage perdu un instant : on garde la position la plus proche, sinon le cadre saute.
  let nearest: { x: number; y: number; gap: number } | null = null;
  for (const sample of samples ?? []) {
    const gap = Math.abs(sample.t - t);
    if (nearest && gap >= nearest.gap) continue;
    const face = sample.faces.find((f) => inside(f, area));
    if (face) nearest = { x: center(face), y: face.y + face.h / 2, gap };
  }
  return nearest;
}

export function layoutAt({ t, shots, mode, facecam, overrides, sourceRatio, faces }: LayoutInput): Layer[] {
  const index = shotIndex(shots, t);
  const shot = shots[index];
  const override = overrides[index] ?? {};
  const wanted = override.mode ?? mode;
  const x = override.x ?? (shot ? pathAt(shot, t) : 0.5);

  if (wanted === "gaming" && facecam) {
    const cam: Rect = { x: 0, y: 0, w: OUT_W, h: CAM_HEIGHT };
    const game: Rect = { x: 0, y: CAM_HEIGHT, w: OUT_W, h: OUT_H - CAM_HEIGHT };
    let view = coverWithin(sourceRatio, facecam, cam);
    // La zone est élargie pour suivre un visage qui bouge près de son bord.
    const left = Math.max(0, facecam.x - facecam.w * 0.2);
    const top = Math.max(0, facecam.y - facecam.h * 0.2);
    const around = { x: left, y: top, w: Math.min(1, facecam.x + facecam.w * 1.2) - left, h: Math.min(1, facecam.y + facecam.h * 1.2) - top };
    const face = track(faces, t, around);
    if (face) {
      const w = view.w / 1.35;
      const h = view.h / 1.35;
      view = { x: clamp(face.x - w / 2, around.x, around.x + around.w - w), y: clamp(face.y - h / 2, around.y, around.y + around.h - h), w, h };
    }
    return [
      { src: view, dst: cam },
      { src: cover(sourceRatio, game, override.x ?? 0.5), dst: game },
    ];
  }
  // Source déjà verticale : rien à recadrer.
  if (sourceRatio <= OUT_W / OUT_H + 0.01) return [{ src: cover(sourceRatio, FULL), dst: FULL }];

  if (wanted === "blur") {
    const height = Math.round(OUT_W / sourceRatio);
    return [
      { src: cover(sourceRatio, FULL), dst: FULL, blur: true },
      { src: { x: 0, y: 0, w: 1, h: 1 }, dst: { x: 0, y: Math.round((OUT_H - height) / 2), w: OUT_W, h: height } },
    ];
  }
  if (wanted === "split" && shot?.pair) {
    return shot.pair.map((face, i) => {
      const dst: Rect = { x: 0, y: (i * OUT_H) / 2, w: OUT_W, h: OUT_H / 2 };
      const base = cover(sourceRatio, dst);
      const zoom = clamp(base.h / (face.h * 3), 1, 2);
      const now = track(faces, t, { x: center(face) - 0.15, y: face.y - 0.2, w: 0.3, h: face.h + 0.4 });
      const x = now?.x ?? center(face);
      const y = now ? now.y + face.h * 0.2 : face.y + face.h * 0.7;
      return { src: cover(sourceRatio, dst, x, y, zoom), dst };
    });
  }
  return [{ src: cover(sourceRatio, FULL, wanted === "center" ? (override.x ?? 0.5) : x), dst: FULL }];
}

/** Propose la zone facecam à partir du visage le plus régulier de la vidéo. */
export function suggestFacecam(samples: Face[][], sourceRatio: number): Rect | null {
  const clusters: Face[][] = [];
  for (const face of samples.flatMap((f) => f.slice(0, 2))) {
    const cluster = clusters.find((c) => iou(face, c[0]!) > 0.3);
    if (cluster) cluster.push(face);
    else clusters.push([face]);
  }
  if (!clusters.length) return null;
  const face = medianFace(clusters.reduce((a, b) => (b.length > a.length ? b : a)));
  const h = Math.min(1, face.h * 2.4);
  const w = Math.min(1, (h * (OUT_W / CAM_HEIGHT)) / sourceRatio);
  return { x: clamp(center(face) - w / 2, 0, 1 - w), y: clamp(face.y + face.h / 2 - h / 2, 0, 1 - h), w, h };
}

/** Bande verticale de la sortie (0 à 1) occupée par le visage principal, pour placer les sous-titres. */
export function faceBand(layers: Layer[], faces: Face[]): [number, number] | null {
  const face = [...faces].sort((a, b) => weight(b) - weight(a))[0];
  if (!face) return null;
  for (const layer of layers) {
    if (layer.blur) continue;
    const { src, dst } = layer;
    const cx = center(face);
    const cy = face.y + face.h / 2;
    if (cx < src.x || cx > src.x + src.w || cy < src.y || cy > src.y + src.h) continue;
    const toOut = (y: number) => (dst.y + ((y - src.y) / src.h) * dst.h) / OUT_H;
    return [toOut(face.y), toOut(face.y + face.h)];
  }
  return null;
}
