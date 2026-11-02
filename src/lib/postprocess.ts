import type { Settings, StereoData, VariantKey } from '@/lib/types';
import { biquad } from './audio/biquad';

/** Aplica pós-processamento (filtro de artefatos, ganho, normalização) a uma variante. */
export function postProcess(data: StereoData, key: VariantKey, settings: Settings): StereoData {
  let left = Float32Array.from(data.left);
  let right = Float32Array.from(data.right);
  const fs = data.sampleRate;

  if (settings.artifactFilter) {
    // Reduz sopro metálico: vozes ganham cortes suaves nas extremidades;
    // stems musicais ganham corte apenas sub-audível.
    if (key === 'vocals' || key === 'karaoke') {
      left = biquad(left, 'highpass', fs, 40, 0.6);
      right = biquad(right, 'highpass', fs, 40, 0.6);
      left = biquad(left, 'lowpass', fs, 15500, 0.6);
      right = biquad(right, 'lowpass', fs, 15500, 0.6);
    } else if (key !== 'original') {
      left = biquad(left, 'highpass', fs, 18, 0.6);
      right = biquad(right, 'highpass', fs, 18, 0.6);
    }
  }

  const gain = Math.pow(10, settings.gainDb / 20);
  if (gain !== 1) {
    for (let i = 0; i < left.length; i++) {
      left[i] *= gain;
      right[i] *= gain;
    }
  }

  if (settings.normalize) {
    let peak = 1e-6;
    for (let i = 0; i < left.length; i++) {
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    const g = 0.97 / peak;
    for (let i = 0; i < left.length; i++) {
      left[i] *= g;
      right[i] *= g;
    }
  }

  return { left, right, sampleRate: fs };
}

/** Soma stems em instrumental (drums + bass + other). */
export function sumInstrumental(parts: StereoData[], sampleRate: number): StereoData {
  const n = Math.max(...parts.map((p) => p.left.length));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (const p of parts) {
    for (let i = 0; i < p.left.length; i++) {
      left[i] += p.left[i];
      right[i] += p.right[i];
    }
  }
  return { left, right, sampleRate };
}
