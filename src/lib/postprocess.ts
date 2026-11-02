import type { Settings, StereoData, VariantKey } from '@/lib/types';
import { biquad, createBiquadFilter } from './audio/biquad';

/** Aplica pós-processamento (filtro de artefatos, ganho, normalização) a uma variante. */
export function postProcess(data: StereoData, key: VariantKey, settings: Settings): StereoData {
  let left: Float32Array = Float32Array.from(data.left);
  let right: Float32Array = Float32Array.from(data.right);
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

// ---------------------------------------------------------------- assíncrono

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export interface AsyncPostOpts {
  onProgress?: (pct: number) => void;
  shouldStop?: () => boolean | null | 'cancel' | 'pause';
  chunkSec?: number;
}

/**
 * Pós-processamento em blocos — idêntico ao `postProcess`, mas cede a thread
 * entre blocos para a UI não travar em músicas longas (celulares).
 */
export async function postProcessAsync(
  data: StereoData,
  key: VariantKey,
  settings: Settings,
  opts: AsyncPostOpts = {},
): Promise<StereoData> {
  const fs = data.sampleRate;
  const n = data.left.length;
  // In-place: os buffers chegam sempre frescos (saída de dspSeparateAsync /
  // sumInstrumental) e ninguém mais os referencia — filtrar direto economiza
  // ~2× a duração da música em RAM (crítico em celulares com músicas longas).
  const left = data.left;
  const right = data.right;
  const chunk = Math.max(1024, Math.floor((opts.chunkSec ?? 1) * fs));
  let lastYield = performance.now();
  const stopErr = () => new Error(opts.shouldStop?.() === 'cancel' ? '__CANCEL__' : '__PAUSE__');

  const tick = async (frac: number) => {
    if (performance.now() - lastYield > 30) {
      opts.onProgress?.(frac);
      await yieldToUi();
      lastYield = performance.now();
    }
    if (opts.shouldStop?.()) throw stopErr();
  };

  // Filtro de artefatos (mesma lógica do postProcess, mas com estado entre blocos)
  if (settings.artifactFilter) {
    if (key === 'vocals' || key === 'karaoke') {
      const hpL = createBiquadFilter('highpass', fs, 40, 0.6);
      const hpR = createBiquadFilter('highpass', fs, 40, 0.6);
      const lpL = createBiquadFilter('lowpass', fs, 15500, 0.6);
      const lpR = createBiquadFilter('lowpass', fs, 15500, 0.6);
      for (let from = 0; from < n; from += chunk) {
        const to = Math.min(n, from + chunk);
        hpL.run(left, from, to);
        hpR.run(right, from, to);
        lpL.run(left, from, to);
        lpR.run(right, from, to);
        await tick(to / n);
      }
    } else if (key !== 'original') {
      const hpL = createBiquadFilter('highpass', fs, 18, 0.6);
      const hpR = createBiquadFilter('highpass', fs, 18, 0.6);
      for (let from = 0; from < n; from += chunk) {
        const to = Math.min(n, from + chunk);
        hpL.run(left, from, to);
        hpR.run(right, from, to);
        await tick(to / n);
      }
    }
  }

  // Ganho
  const gain = Math.pow(10, settings.gainDb / 20);
  if (gain !== 1) {
    for (let from = 0; from < n; from += chunk) {
      const to = Math.min(n, from + chunk);
      for (let i = from; i < to; i++) {
        left[i] *= gain;
        right[i] *= gain;
      }
      await tick(to / n);
    }
  }

  // Normalização (1ª passada: pico; 2ª: aplica)
  if (settings.normalize) {
    let peak = 1e-6;
    for (let from = 0; from < n; from += chunk) {
      const to = Math.min(n, from + chunk);
      for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      await tick(to / n);
    }
    const g = 0.97 / peak;
    for (let from = 0; from < n; from += chunk) {
      const to = Math.min(n, from + chunk);
      for (let i = from; i < to; i++) {
        left[i] *= g;
        right[i] *= g;
      }
      await tick(to / n);
    }
  }

  opts.onProgress?.(1);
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
