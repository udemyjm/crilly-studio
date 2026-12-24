// Sonie intégrée selon ITU-R BS.1770-4 : filtre K, blocs de 400 ms, double seuil.

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

function kWeighting(rate: number): [Biquad, Biquad] {
  // Étagère haute puis passe-haut, recalculés pour la fréquence d'échantillonnage.
  let k = Math.tan((Math.PI * 1681.974450955533) / rate);
  const q1 = 0.7071752369554196;
  const vh = Math.pow(10, 3.999843853973347 / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  let a0 = 1 + k / q1 + k * k;
  const shelf = {
    b0: (vh + (vb * k) / q1 + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q1 + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q1 + k * k) / a0,
  };
  k = Math.tan((Math.PI * 38.13547087602444) / rate);
  const q2 = 0.5003270373238773;
  a0 = 1 + k / q2 + k * k;
  const high = { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q2 + k * k) / a0 };
  return [shelf, high];
}

function filter(input: Float32Array, f: Biquad): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i]!;
    const y = f.b0 * x + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    out[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  return out;
}

/** Sonie en LUFS, ou null si la piste est pratiquement muette. */
export function integratedLoudness(channels: Float32Array[], rate: number): number | null {
  const [shelf, high] = kWeighting(rate);
  const weighted = channels.map((c) => filter(filter(c, shelf), high));
  const length = weighted[0]?.length ?? 0;
  const block = Math.min(length, Math.round(rate * 0.4));
  const step = Math.max(1, Math.round(rate * 0.1));
  if (!block) return null;
  const powers: number[] = [];
  for (let start = 0; start + block <= length; start += step) {
    let power = 0;
    for (const channel of weighted) {
      let sum = 0;
      for (let i = start; i < start + block; i++) sum += channel[i]! * channel[i]!;
      power += sum / block;
    }
    powers.push(power);
  }
  const lufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const audible = powers.filter((p) => p > 0 && lufs(p) > -70);
  if (!audible.length) return null;
  const gate = lufs(mean(audible)) - 10;
  return lufs(mean(audible.filter((p) => lufs(p) > gate)));
}

/** Limiteur à anticipation : aucun échantillon ne dépasse le plafond, sans écrêtage brutal. */
export function limit(channels: Float32Array[], rate: number, ceilingDb = -1.5): void {
  const length = channels[0]?.length ?? 0;
  const ceiling = Math.pow(10, ceilingDb / 20);
  const gain = new Float32Array(length).fill(1);
  for (let i = 0; i < length; i++) {
    let peak = 0;
    for (const c of channels) peak = Math.max(peak, Math.abs(c[i]!));
    if (peak > ceiling) gain[i] = ceiling / peak;
  }
  const attack = Math.exp(-1 / (rate * 0.002));
  const release = Math.exp(-1 / (rate * 0.08));
  for (let i = length - 2; i >= 0; i--) gain[i] = Math.min(gain[i]!, 1 - (1 - gain[i + 1]!) * attack);
  for (let i = 1; i < length; i++) gain[i] = Math.min(gain[i]!, 1 - (1 - gain[i - 1]!) * release);
  for (const c of channels) for (let i = 0; i < length; i++) c[i] = c[i]! * gain[i]!;
}

export function normalizeLoudness(channels: Float32Array[], rate: number, target = -14): void {
  const measured = integratedLoudness(channels, rate);
  if (measured === null) return;
  const gain = Math.pow(10, Math.min(24, target - measured) / 20);
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] = c[i]! * gain;
  limit(channels, rate);
}

/** Fondus courts aux raccords pour éviter les clics. */
export function fadeEdges(channels: Float32Array[], rate: number, ms = 8): void {
  for (const c of channels) {
    const n = Math.min(Math.floor((rate * ms) / 1000), Math.floor(c.length / 2));
    for (let i = 0; i < n; i++) {
      c[i] = c[i]! * (i / n);
      c[c.length - 1 - i] = c[c.length - 1 - i]! * (i / n);
    }
  }
}
