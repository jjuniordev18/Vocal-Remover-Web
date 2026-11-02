import type { StereoData } from '@/lib/types';
import { biquad, biquadInPlace } from './biquad';

export interface DspResult {
  vocals: StereoData;
  instrumental: StereoData;
}

/**
 * Motor DSP (sem IA): separação por canal central (mid/side) + banda vocal.
 * - vocals: conteúdo central (mid) filtrado na faixa típica de voz (100 Hz – 12 kHz)
 * - instrumental: complemento exato (original − vocals), preserva baixo/percussão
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
