import type { StereoData, Peaks } from '@/lib/types';

/** Calcula picos (min/max) para desenhar waveform com `points` colunas. */
export function computePeaks(data: StereoData, points = 1400): Peaks {
  const n = data.left.length;
  const pts = Math.min(points, Math.max(1, Math.floor(n / 8)));
  const per = Math.max(1, Math.floor(n / pts));
  const min = new Float32Array(pts);
  const max = new Float32Array(pts);

  for (let p = 0; p < pts; p++) {
    const start = p * per;
    const end = Math.min(n, start + per);
    let mn = 0, mx = 0;
    for (let i = start; i < end; i++) {
      const v = (data.left[i] + data.right[i]) / 2;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    min[p] = mn;
    max[p] = mx;
  }
  return { min, max };
}

/** Normaliza picos para altura máxima estável entre variantes. */
export function peaksExtent(p: Peaks): number {
  let e = 0.0001;
  for (let i = 0; i < p.min.length; i++) {
    e = Math.max(e, Math.abs(p.min[i]), Math.abs(p.max[i]));
  }
  return e;
}
