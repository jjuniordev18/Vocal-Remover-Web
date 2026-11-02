import type { StereoData } from '@/lib/types';

/**
 * Pitch shift granular (preserva a duração): janelas Hann sobrepostas
 * lidas com passo escalado pelo fator de pitch. Qualidade estilo "karaoke" — aceitável.
 */
export function pitchShiftChannel(x: Float32Array, semitones: number): Float32Array {
  const factor = Math.pow(2, semitones / 12);
  if (Math.abs(semitones) < 0.01) return Float32Array.from(x);

  const grain = Math.floor(0.1 * 44100); // 100 ms
  const hopOut = Math.floor(grain / 2);
  const y = new Float32Array(x.length);
  const win = new Float32Array(grain);
  for (let i = 0; i < grain; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grain - 1)));

  let outPos = 0;
  let readPos = 0;
  const hopIn = hopOut * factor;
  while (outPos + grain < x.length) {
    for (let i = 0; i < grain; i++) {
      const src = readPos + i * factor;
      const i0 = Math.floor(src);
      if (i0 + 1 >= x.length) break;
      const frac = src - i0;
      const s = x[i0] * (1 - frac) + x[i0 + 1] * frac;
      y[outPos + i] += s * win[i];
    }
    readPos += hopIn;
    outPos += hopOut;
  }
  // Normaliza pela soma das janelas (aproximação: 0.5 em média)
  for (let i = 0; i < y.length; i++) y[i] *= 1.6;
  return y;
}

export function pitchShift(data: StereoData, semitones: number): StereoData {
  return {
    left: pitchShiftChannel(data.left, semitones),
    right: pitchShiftChannel(data.right, semitones),
    sampleRate: data.sampleRate,
  };
}

/** Muda a duração por resample linear (altera o tom junto — modo "velocidade e tom juntos"). */
export function resampleSpeed(data: StereoData, speed: number): StereoData {
  const n = data.left.length;
  const outLen = Math.max(1, Math.floor(n / speed));
  const out = new Float32Array(outLen);
  const outR = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const src = i * speed;
    const i0 = Math.floor(src);
    const i1 = Math.min(i0 + 1, n - 1);
    const frac = src - i0;
    out[i] = data.left[i0] * (1 - frac) + data.left[i1] * frac;
    outR[i] = data.right[i0] * (1 - frac) + data.right[i1] * frac;
  }
  return { left: out, right: outR, sampleRate: data.sampleRate };
}

/**
 * Time stretch (muda duração, preserva tom): resample pela velocidade
 * e corrige o tom com pitch shift inverso.
 */
export function timeStretch(data: StereoData, speed: number): StereoData {
  const resampled = resampleSpeed(data, speed);
  const corr = -12 * Math.log2(speed);
  return pitchShift(resampled, corr);
}
