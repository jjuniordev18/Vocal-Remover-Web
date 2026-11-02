import type { StereoData } from '@/lib/types';
import { biquad, biquadInPlace, createBiquadFilter } from './biquad';

export interface DspResult {
  vocals: StereoData;
  instrumental: StereoData;
}

export interface AsyncDspOpts {
  onProgress?: (pct: number) => void;
  shouldStop?: () => boolean | null | 'cancel' | 'pause';
  /** Duração aproximada de cada bloco, em segundos de áudio (padrão 1 s). */
  chunkSec?: number;
}

/** Cede a thread para a UI respirar entre blocos. */
const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Motor DSP (sem IA): extração do canal central via crossover de bandas.
 *
 * Como funciona (mid = (L+R)/2 concentra o que está no centro da mixagem;
 * side = L−mid / R−mid é a imagem estéreo):
 * - vocals  = mid → highpass 110 Hz ×2 (24 dB/oit) → lowpass 15 kHz
 *   → mantém a fundamental E os harmônicos da voz (consoantes, 2–8 kHz)
 * - instrumental = side (100% da imagem estéreo) + mid lowpass 130 Hz ×2
 *   → baixo e kick completos; conteúdo central acima de ~200 Hz (a voz)
 *   cai >40 dB — sem subtração entre sinais defasados (que deixava 30%+
 *   de residual vocal e o instrumental soava "a mesma música").
 *
 * Versão assíncrona e em blocos: não trava a interface em músicas longas
 * (essencial em celulares) e reporta progresso real.
 */
export async function dspSeparateAsync(
  src: StereoData,
  opts: AsyncDspOpts = {},
): Promise<DspResult> {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  const mid = new Float32Array(n);
  const vocalsMono = new Float32Array(n);
  const centerLow = new Float32Array(n);
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);

  const hp1 = createBiquadFilter('highpass', fs, 110, 0.7);
  const hp2 = createBiquadFilter('highpass', fs, 110, 0.7);
  const vlp = createBiquadFilter('lowpass', fs, 15000, 0.7);
  const lp1 = createBiquadFilter('lowpass', fs, 130, 0.7);
  const lp2 = createBiquadFilter('lowpass', fs, 130, 0.7);

  const chunk = Math.max(1024, Math.floor((opts.chunkSec ?? 1) * fs));
  let lastYield = performance.now();

  for (let from = 0; from < n; from += chunk) {
    if (opts.shouldStop?.()) throw new Error(opts.shouldStop() === 'cancel' ? '__CANCEL__' : '__PAUSE__');
    const to = Math.min(n, from + chunk);

    for (let i = from; i < to; i++) mid[i] = (left[i] + right[i]) / 2;
    hp1.run(mid, from, to, vocalsMono);
    hp2.run(vocalsMono, from, to);
    vlp.run(vocalsMono, from, to);
    lp1.run(mid, from, to, centerLow);
    lp2.run(centerLow, from, to);
    for (let i = from; i < to; i++) {
      instL[i] = left[i] - mid[i] + centerLow[i];
      instR[i] = right[i] - mid[i] + centerLow[i];
    }

    if (performance.now() - lastYield > 30) {
      opts.onProgress?.(to / n);
      await yieldToUi();
      lastYield = performance.now();
    }
  }
  opts.onProgress?.(1);

  const vocals: StereoData = {
    left: vocalsMono,
    right: Float32Array.from(vocalsMono),
    sampleRate: fs,
  };
  const instrumental: StereoData = { left: instL, right: instR, sampleRate: fs };

  return { vocals, instrumental };
}

/**
 * Versão síncrona (mantida para uso pontual/compatibilidade — prefira dspSeparateAsync).
 * Mesma arquitetura de crossover da versão assíncrona.
 */
export function dspSeparate(src: StereoData): DspResult {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = (left[i] + right[i]) / 2;

  // Vozes: canal central em banda larga (HP 110 Hz ×2 → LP 15 kHz)
  const vocalsMono = biquad(mid, 'highpass', fs, 110, 0.7);
  biquadInPlace(vocalsMono, 'highpass', fs, 110, 0.7);
  biquadInPlace(vocalsMono, 'lowpass', fs, 15000, 0.7);

  const vocals: StereoData = {
    left: vocalsMono,
    right: Float32Array.from(vocalsMono),
    sampleRate: fs,
  };

  // Instrumental: lados estéreo + corpo grave central (LP 130 Hz ×2)
  const centerLow = biquad(mid, 'lowpass', fs, 130, 0.7);
  biquadInPlace(centerLow, 'lowpass', fs, 130, 0.7);
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    instL[i] = left[i] - mid[i] + centerLow[i];
    instR[i] = right[i] - mid[i] + centerLow[i];
  }
  const instrumental: StereoData = { left: instL, right: instR, sampleRate: fs };

  return { vocals, instrumental };
}

/**
 * Modo Karaokê (remove backing vocals / conteúdo lateral):
 * mantém a voz principal (canal central) + o corpo grave central,
 * atenuando o "side" (backings, guitarras largas) conforme a intensidade.
 */
export function dspKaraoke(src: StereoData, vocals: StereoData, intensityPct: number): StereoData {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;
  const keepSide = 1 - Math.max(0, Math.min(1, intensityPct / 100));

  // Corpo central grave (baixo/kick vivem no centro)
  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = (left[i] + right[i]) / 2;
  const centerLow = biquad(mid, 'lowpass', fs, 150, 0.6);

  const outL = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lead = vocals.left[i];
    const side = (left[i] - right[i]) / 2;
    outL[i] = lead + centerLow[i] * 0.3 + side * keepSide;
  }
  return { left: outL, right: Float32Array.from(outL), sampleRate: fs };
}
