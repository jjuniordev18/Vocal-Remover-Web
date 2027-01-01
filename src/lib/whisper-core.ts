// ============================================================================
// Núcleo puro da transcrição (sem DOM, sem worker) — compartilhado entre
// o worker de inferência e o cliente da thread principal.
// ============================================================================

import type { TimedLyric, LyricWord } from '@/lib/lyrics';
import type { StereoData } from '@/lib/types';

export const WHISPER_MODELS = {
  tiny: { id: 'onnx-community/whisper-tiny_timestamped', label: 'Rápido · Tiny (~42 MB)', size: '~42 MB' },
  base: { id: 'onnx-community/whisper-base_timestamped', label: 'Recomendado · Base (~85 MB)', size: '~85 MB' },
  small: { id: 'onnx-community/whisper-small_timestamped', label: 'Máxima qualidade · Small (~250 MB)', size: '~250 MB' },
} as const;

export type WhisperModelKey = keyof typeof WHISPER_MODELS;

const TARGET_CHUNK_SEC = 24;
const BOUNDARY_SEARCH_SEC = 4;

/** RMS por janela (para escolher pontos de corte em silêncios). */
function windowRms(mono: Float32Array, fs: number, winSec = 0.4): { rms: Float32Array; hop: number } {
  const hop = Math.max(1, Math.floor(fs * 0.05)); // passos de 50 ms
  const win = Math.max(1, Math.floor(winSec * fs));
  const n = Math.max(1, Math.floor((mono.length - win) / hop) + 1);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    const s = i * hop;
    for (let j = s; j < s + win && j < mono.length; j++) acc += mono[j] * mono[j];
    rms[i] = Math.sqrt(acc / win);
  }
  return { rms, hop };
}

/** Escolhe limites de segmentos (~TARGET_CHUNK_SEC) nos vales de energia.
 *  Retorna índices [0, …, mono.length] em amostras de 16 kHz. */
export function planBoundaries(mono: Float32Array, targetSec = TARGET_CHUNK_SEC): number[] {
  const fs = 16000;
  const total = mono.length;
  if (total <= targetSec * fs * 1.2) return [0, total];

  const { rms, hop } = windowRms(mono, fs);
  const bounds: number[] = [0];
  let target = targetSec;
  while (target * fs < total - 2 * fs) {
    // procura o vale de RMS num ±BOUNDARY_SEARCH_SEC ao redor do alvo
    const center = Math.floor(target * fs / hop);
    const span = Math.floor((BOUNDARY_SEARCH_SEC * fs) / hop);
    const lo = Math.max(bounds[bounds.length - 1] + Math.floor(4 * fs / hop), center - span);
    const hi = Math.min(rms.length - 1, center + span);
    let best = center;
    let bestVal = Infinity;
    for (let i = lo; i <= hi; i++) {
      if (rms[i] < bestVal) {
        bestVal = rms[i];
        best = i;
      }
    }
    bounds.push(best * hop);
    target += targetSec;
  }
  bounds.push(total);
  return bounds;
}

/** Agrupa palavras cronometradas em versos: quebra em pausas (>maxGap s) ou
 *  comprimento máximo. `t` da linha = início da 1ª palavra. */
export function groupWordsIntoLines(
  words: Array<{ text: string; start: number; end: number }>,
  maxGap = 1.1,
  maxChars = 46
): TimedLyric[] {
  const lines: TimedLyric[] = [];
  let cur: Array<{ text: string; start: number; end: number }> = [];

  const flush = () => {
    if (!cur.length) return;
    const w: LyricWord[] = cur.map((x) => ({ t: x.start, text: x.text }));
    lines.push({
      t: cur[0].start,
      end: cur[cur.length - 1].end,
      text: w.map((x) => x.text).join(' ').trim(),
      words: w,
    });
    cur = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.text.trim()) continue;
    if (cur.length) {
      const gap = w.start - cur[cur.length - 1].end;
      const len = cur.reduce((a, x) => a + x.text.length + 1, 0);
      if (gap > maxGap || len + w.text.length > maxChars) flush();
    }
    cur.push(w);
  }
  flush();
  return lines.filter((l) => l.text.length > 0);
}

/** Mistura para mono e reamostra para 16 kHz via OfflineAudioContext (thread
 *  principal — OfflineAudioContext não existe em workers), com high-pass
 *  suave em 70 Hz (limpa o rumble que engasga o Whisper). */
export async function toMono16k(data: StereoData, maxSec?: number): Promise<Float32Array> {
  const fs = data.sampleRate;
  const len = maxSec && maxSec > 0 ? Math.min(data.left.length, Math.floor(maxSec * fs)) : data.left.length;
  if (len < fs / 2) throw new Error('Áudio muito curto para transcrever (mínimo ~0,5 s).');
  const dur = len / fs;
  const outLen = Math.max(1, Math.ceil(dur * 16000));
  const off = new OfflineAudioContext(1, outLen, 16000);
  const buf = off.createBuffer(2, len, fs);
  buf.copyToChannel(data.left.slice(0, len), 0);
  buf.copyToChannel(data.right.slice(0, len), 1);
  const src = off.createBufferSource();
  src.buffer = buf;
  const hp = off.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 70;
  hp.Q.value = 0.5;
  src.connect(hp);
  hp.connect(off.destination);
  src.start(0);
  const rendered = await off.startRendering();
  return rendered.getChannelData(0).slice();
}
