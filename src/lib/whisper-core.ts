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
    // Teto rígido: o Whisper trabalha em janelas de 30 s — segmento acima
    // disso faz a lib falhar por dentro (ex.: ".reduce" de undefined nos
    // timestamps por palavra). Vale de energia nunca passa de 28 s.
    const prev = bounds[bounds.length - 1];
    const bound = Math.min(best * hop, prev + 28 * fs);
    bounds.push(Math.max(bound, prev + Math.floor(4 * fs)));
    target += targetSec;
  }
  bounds.push(total);
  return bounds;
}

/** Agrupa palavras cronometradas em versos: quebra em pausas (>maxGap s) ou
 *  comprimento máximo. `t` da linha = início da 1ª palavra. */
export function groupWordsIntoLines(
  words: Array<{ text: string; start: number; end: number }> | null | undefined,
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

  for (let i = 0; i < (words?.length ?? 0); i++) {
    const w = words![i];
    if (!w || typeof w.text !== 'string' || !w.text.trim()) continue;
    if (!Number.isFinite(w.start)) continue;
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


// ------------------------------------------------- saída do transformers.js

export interface WhisperWord { text: string; start: number; end: number }

/** Formato cru que o pipeline ASR pode devolver — tudo opcional de propósito:
 *  sem chunks, sem timestamp, texto vazio e até saída indefinida acontecem
 *  (trecho instrumental, modelo base, áudio curto) e nada disso pode quebrar. */
export interface WhisperOutputLike {
  text?: unknown;
  chunks?: Array<{ text?: unknown; timestamp?: unknown }> | null;
}

/** Converte a saída crua do Whisper em palavras cronometradas, tolerando
 *  qualquer formato parcial. Sem chunks mas com texto: distribui as palavras
 *  pelo intervalo do segmento (aproximação declarada via `approximate`). */
export function parseWhisperOutput(
  out: WhisperOutputLike | null | undefined,
  offsetSec: number,
  segmentSec: number,
  wordLevel: boolean
): { words: WhisperWord[]; approximate: boolean } {
  const words: WhisperWord[] = [];
  const chunks = Array.isArray(out?.chunks) ? out.chunks : [];
  for (const ch of chunks) {
    const text = typeof ch?.text === 'string' ? ch.text.trim() : '';
    if (!text) continue;
    const ts = Array.isArray(ch.timestamp) ? ch.timestamp : [];
    const a = typeof ts[0] === 'number' && Number.isFinite(ts[0]) ? ts[0] : 0;
    const b = typeof ts[1] === 'number' && Number.isFinite(ts[1]) ? ts[1] : a;
    const start = a + offsetSec;
    const end = Math.max(start, b + offsetSec);
    const parts = text.split(/\s+/).filter(Boolean);
    if (parts.length === 1 || wordLevel) {
      words.push({ text, start, end });
    } else {
      const per = Math.max(0.12, (end - start) / parts.length);
      parts.forEach((w, i) => words.push({ text: w, start: start + i * per, end: start + (i + 1) * per }));
    }
  }
  if (words.length) return { words, approximate: false };
  const text = typeof out?.text === 'string' ? out.text.trim() : '';
  if (!text) return { words: [], approximate: false };
  const parts = text.split(/\s+/).filter(Boolean);
  const dur = Math.max(0.5, segmentSec);
  const per = dur / parts.length;
  return {
    words: parts.map((w, i) => ({ text: w, start: offsetSec + i * per, end: offsetSec + (i + 1) * per })),
    approximate: true,
  };
}

// ------------------------------------------------- escada device/dtype
//
// Diagnóstico 2027-01-01: com o áudio real de Gomes, modelo Base, idioma
// 'pt' e os dois dtypes (q8 e fp32+q4) transcrevem normalmente em CPU.
// Na máquina dele (GPU integrada AMD + Brave) TODOS os segmentos falhavam:
// o pipeline WebGPU era criado, mas a inferência quebrava — e o código só
// tinha fallback na CRIAÇÃO do pipeline, nunca na inferência. A escada
// abaixo é percorrida também quando a inferência falha: WebGPU → WASM q8
// → WASM fp32 (dtype que carrega em qualquer runtime).

export interface WhisperRung {
  device: 'webgpu' | 'wasm';
  dtype: string | { encoder_model: string; decoder_model_merged: string };
  label: string;
}

export function buildWhisperLadder(hasWebGpu: boolean, devicePref?: 'webgpu' | 'wasm'): WhisperRung[] {
  const rungs: WhisperRung[] = [];
  if (hasWebGpu && devicePref !== 'wasm') {
    rungs.push({
      device: 'webgpu',
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
      label: 'WebGPU (encoder fp32 + decoder q4)',
    });
  }
  rungs.push({ device: 'wasm', dtype: 'q8', label: 'CPU/WASM (q8)' });
  rungs.push({ device: 'wasm', dtype: 'fp32', label: 'CPU/WASM (fp32)' });
  return rungs;
}

/** Valida/limpa o áudio antes do Whisper: amostra não-finita (NaN/Infinity
 *  vindo da separação) vira 0 e o sinal é limitado a [-1, 1]. Devolve
 *  estatísticas para o registro — pico ~0 denuncia stem silencioso. */
export function sanitizeAudioForWhisper(audio: Float32Array): {
  audio: Float32Array;
  peak: number;
  rms: number;
  fixed: number;
} {
  const out = new Float32Array(audio.length);
  let peak = 0;
  let acc = 0;
  let fixed = 0;
  for (let i = 0; i < audio.length; i++) {
    let v = audio[i];
    if (!Number.isFinite(v)) { v = 0; fixed++; }
    if (v > 1) { v = 1; fixed++; } else if (v < -1) { v = -1; fixed++; }
    out[i] = v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    acc += v * v;
  }
  return { audio: out, peak, rms: audio.length ? Math.sqrt(acc / audio.length) : 0, fixed };
}

/** Sentinelas internas: distinguem "modelo não carregou" de "inferência
 *  falhou em todos os devices" sem vazar inglês para a tela. */
export const WHISPER_LOAD_FAILED = '__WHISPER_LOAD_FAILED__';
export const WHISPER_INFER_FAILED = '__WHISPER_INFER_FAILED__';

/** Traduz qualquer falha da transcrição para português acionável. O erro
 *  original NUNCA vai para a tela — quem chama registra no log do app. */
export function friendlyTranscribeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg === '__CANCEL__') return msg;
  if (msg.startsWith(WHISPER_LOAD_FAILED)) {
    return 'O modelo de transcrição não carregou neste navegador (download ou cache). Confira a conexão, tente de novo; se repetir, copie o diagnóstico na aba Legendas e me mande.';
  }
  if (msg.startsWith(WHISPER_INFER_FAILED)) {
    return 'O modelo carregou, mas a transcrição falhou na placa de vídeo e também na CPU. Copie o diagnóstico na aba Legendas (botão ao lado de Iniciar transcrição) e me mande — o erro original de cada tentativa está lá.';
  }
  const m = msg.toLowerCase();
  if (/failed to fetch|network|load failed|err_internet|err_network|http \d|download/.test(m)) {
    return 'Não consegui baixar o modelo de transcrição. Confira a conexão e tente de novo — depois do primeiro download ele fica guardado no navegador.';
  }
  if (/out of memory|oom|allocation|memory/.test(m)) {
    return 'Faltou memória para transcrever. Feche outras abas/apps pesados e tente o modelo Tiny, que é bem mais leve.';
  }
  if (/webgpu|gpu|adapter|device.*lost/.test(m)) {
    return 'A placa de vídeo não deu conta da transcrição. Tente de novo (o app cai para CPU) ou use o modelo Tiny.';
  }
  if (/muito curto/.test(m)) return msg;
  if (/cannot read properties|is not a function|undefined|null|reduce|chunks|timestamp/.test(m)) {
    return 'O modelo tropeçou num trecho deste áudio. Tente de novo; se repetir, troque o modelo (Tiny ou Small) ou transcreva a partir do áudio original.';
  }
  if (/[\u00e0-\u00ff]/.test(m) && !/cannot|failed|error:/.test(m)) return msg; // já é português nosso
  return 'A transcrição falhou neste áudio. Tente de novo; se repetir, troque o modelo (Tiny ou Small). O detalhe técnico ficou no registro do app.';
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
