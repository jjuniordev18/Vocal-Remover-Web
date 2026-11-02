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
 * Motor DSP (sem IA): separação por canal central (mid/side) + banda vocal.
 * - vocals: conteúdo central (mid) filtrado na faixa típica de voz (100 Hz – 12 kHz)
 * - instrumental: complemento exato (original − vocals), preserva baixo/percussão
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

  const bp = createBiquadFilter('bandpass', fs, 240, 0.5);
  const hp1 = createBiquadFilter('highpass', fs, 100, 0.6);
  const hp2 = createBiquadFilter('highpass', fs, 100, 0.6);
  const lp = createBiquadFilter('lowpass', fs, 12000, 0.6);

  const chunk = Math.max(1024, Math.floor((opts.chunkSec ?? 1) * fs));
  let lastYield = performance.now();

  for (let from = 0; from < n; from += chunk) {
    if (opts.shouldStop?.()) throw new Error(opts.shouldStop() === 'cancel' ? '__CANCEL__' : '__PAUSE__');
    const to = Math.min(n, from + chunk);

    for (let i = from; i < to; i++) mid[i] = (left[i] + right[i]) / 2;
    bp.run(mid, from, to, vocalsMono);
    hp1.run(vocalsMono, from, to);
    hp2.run(vocalsMono, from, to);
    lp.run(vocalsMono, from, to);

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

  // Instrumental = original − vozes (complemento exato, mantém fase e largura estéreo)
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);
  lastYield = performance.now();
  for (let from = 0; from < n; from += chunk) {
    if (opts.shouldStop?.()) throw new Error(opts.shouldStop() === 'cancel' ? '__CANCEL__' : '__PAUSE__');
    const to = Math.min(n, from + chunk);
    for (let i = from; i < to; i++) {
      instL[i] = left[i] - vocalsMono[i];
      instR[i] = right[i] - vocalsMono[i];
    }
    if (performance.now() - lastYield > 30) {
      opts.onProgress?.(to / n);
      await yieldToUi();
      lastYield = performance.now();
    }
  }
  const instrumental: StereoData = { left: instL, right: instR, sampleRate: fs };

  return { vocals, instrumental };
}

/**
 * Versão síncrona (mantida para uso pontual/compatibilidade — prefira dspSeparateAsync).
 */
export function dspSeparate(src: StereoData): DspResult {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = (left[i] + right[i]) / 2;

  // Vozes estimadas: canal central dentro da banda vocal (bandpass + highpass 2× cascata + lowpass)
  const vocalsMono = biquad(mid, 'bandpass', fs, 240, 0.5);
  biquadInPlace(vocalsMono, 'highpass', fs, 100, 0.6);
  biquadInPlace(vocalsMono, 'highpass', fs, 100, 0.6); // 2ª passada: corta o "piso" grave que sobra
  biquadInPlace(vocalsMono, 'lowpass', fs, 12000, 0.6);

  const vocals: StereoData = {
    left: vocalsMono,
    right: Float32Array.from(vocalsMono),
    sampleRate: fs,
  };

  // Instrumental = original − vozes (complemento exato, mantém fase e largura estéreo)
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    instL[i] = left[i] - vocalsMono[i];
    instR[i] = right[i] - vocalsMono[i];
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
