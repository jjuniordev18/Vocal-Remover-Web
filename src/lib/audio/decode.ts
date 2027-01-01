import type { StereoData } from '@/lib/types';

const TARGET_SR = 44100;

/** Decodifica qualquer formato suportado pelo navegador e resampleia para 44,1 kHz estéreo. */
export async function decodeToStereo44k(
  data: ArrayBuffer,
  nameForLog = 'arquivo'
): Promise<StereoData & { durationSec: number }> {
  const AC: typeof AudioContext =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  try {
    // Compat: Safari antigo e alguns WebViews só implementam a forma com
    // callbacks (a promise pode não existir/nunca resolver). Usamos os dois
    // caminhos com guarda de "settled" — funciona em qualquer navegador.
    const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const ok = (b: AudioBuffer) => { if (!settled) { settled = true; resolve(b); } };
      const fail = (err: unknown) => { if (!settled) { settled = true; reject(err instanceof Error ? err : new Error(String(err))); } };
      try {
        const p = ctx.decodeAudioData(data, ok, fail) as unknown as Promise<AudioBuffer> | undefined;
        if (p && typeof p.then === 'function') p.then(ok, fail);
      } catch (syncErr) {
        fail(syncErr);
      }
    });
    const chL = decoded.getChannelData(0);
    const chR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : chL;

    if (decoded.sampleRate === TARGET_SR) {
      return {
        left: Float32Array.from(chL),
        right: Float32Array.from(chR),
        sampleRate: TARGET_SR,
        durationSec: decoded.duration,
      };
    }

    // Resample linear com jitter suave — qualidade suficiente para entrada
    const ratio = TARGET_SR / decoded.sampleRate;
    const outLen = Math.max(1, Math.floor(decoded.length * ratio));
    const left = new Float32Array(outLen);
    const right = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const src = i / ratio;
      const i0 = Math.floor(src);
      const frac = src - i0;
      const i1 = Math.min(i0 + 1, decoded.length - 1);
      left[i] = chL[i0] * (1 - frac) + chL[i1] * frac;
      right[i] = chR[i0] * (1 - frac) + chR[i1] * frac;
    }
    return { left, right, sampleRate: TARGET_SR, durationSec: outLen / TARGET_SR };
  } finally {
    void ctx.close().catch(() => {});
  }
}

/** Gera um File a partir de buffers estéreo (usado pelo tom de demonstração). */
export function buffersToWavFile(left: Float32Array, right: Float32Array, sampleRate: number, name: string): File {
  const blob = encodeWavBlob([left, right], sampleRate);
  return new File([blob], name, { type: 'audio/wav' });
}

/**
 * Ganchos dos encoders em blocos (WAV aqui, MP3 em ./mp3): progresso real por
 * amostras processadas e cancelamento checado entre blocos. Os encoders cedem
 * o event loop periodicamente (await), então num Web Worker a mensagem de
 * cancelar é recebida e a flag é vista no bloco seguinte.
 */
export interface EncodeHooks {
  /** fração 0..1 de amostras já codificadas */
  onProgress?: (fraction: number) => void;
  isCancelled?: () => boolean;
}

/** Lançado pelos encoders em blocos quando o cancelamento é detectado. */
export class EncodeCancelledError extends Error {
  constructor() {
    super('Exportação cancelada.');
    this.name = 'EncodeCancelledError';
  }
}

/** Cede o event loop — permite receber "cancelar" e pintar progresso. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function wavHeaderView(buffer: ArrayBuffer, numCh: number, len: number, sampleRate: number): DataView {
  const blockAlign = numCh * 2;
  const dataSize = len * blockAlign;
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  return view;
}

function writeWavSamples(view: DataView, channels: Float32Array[], from: number, to: number): void {
  const numCh = channels.length;
  let off = 44 + from * numCh * 2;
  for (let i = from; i < to; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = channels[c][i];
      s = Math.max(-1, Math.min(1, s));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
}

/** Codifica 2 canais Float32 em WAV PCM 16 bits. */
export function encodeWavBlob(channels: Float32Array[], sampleRate: number): Blob {
  const numCh = channels.length;
  const len = channels[0].length;
  const buffer = new ArrayBuffer(44 + len * numCh * 2);
  const view = wavHeaderView(buffer, numCh, len, sampleRate);
  writeWavSamples(view, channels, 0, len);
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * WAV PCM 16 bits em blocos, devolvendo ArrayBuffer (transferível do worker
 * para a thread principal). Reporta progresso e respeita cancelamento entre
 * blocos. Este módulo não usa window/AudioContext no topo, então pode ser
 * importado dentro de um Web Worker.
 */
export async function encodeWavArrayBuffer(
  channels: Float32Array[],
  sampleRate: number,
  hooks: EncodeHooks = {}
): Promise<ArrayBuffer> {
  const numCh = channels.length;
  const len = channels[0]?.length ?? 0;
  if (numCh === 0 || len === 0) throw new Error('Áudio vazio — nada para exportar em WAV.');
  const buffer = new ArrayBuffer(44 + len * numCh * 2);
  const view = wavHeaderView(buffer, numCh, len, sampleRate);

  const BLOCK = 262_144; // ~6 s de áudio por bloco a 44,1 kHz
  for (let from = 0; from < len; from += BLOCK) {
    if (hooks.isCancelled?.()) throw new EncodeCancelledError();
    writeWavSamples(view, channels, from, Math.min(len, from + BLOCK));
    hooks.onProgress?.(Math.min(1, (from + BLOCK) / len));
    if (from + BLOCK < len) await yieldToEventLoop();
  }
  if (hooks.isCancelled?.()) throw new EncodeCancelledError();
  return buffer;
}

/** Gera 12 s de tom de demonstração: voz central com vibrato + backing em lados opostos + baixo central + percussão. */
export function generateDemoBuffers(sampleRate = TARGET_SR): { left: Float32Array; right: Float32Array } {
  const dur = 12;
  const n = sampleRate * dur;
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    // "Voz principal" central: vibrato + harmônicos
    const f0 = 220 + 60 * Math.sin(2 * Math.PI * 0.25 * t);
    const vib = 6 * Math.sin(2 * Math.PI * 5 * t);
    const voice =
      0.35 * Math.sin(2 * Math.PI * (f0 + vib) * t) +
      0.18 * Math.sin(2 * Math.PI * 2 * (f0 + vib) * t) +
      0.09 * Math.sin(2 * Math.PI * 3 * (f0 + vib) * t);
    const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * (t / dur) * Math.PI);
    // Backing vocal em L/R (conteúdo "side")
    const backing = 0.16 * Math.sin(2 * Math.PI * (f0 * 1.5) * t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 2 * t));
    // Baixo central
    const bass = 0.3 * Math.sign(Math.sin(2 * Math.PI * 55 * t)) * 0.5 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 1.2 * t));
    // Percussão (ruído curto a cada 0,5 s) em estéreo largo
    const beat = t % 0.5 < 0.05 ? 1 : 0;
    const noise = (Math.random() * 2 - 1) * 0.22 * beat;

    const lead = voice * env;
    left[i] = Math.max(-1, Math.min(1, lead + backing * 0.9 + bass + noise));
    right[i] = Math.max(-1, Math.min(1, lead - backing * 0.9 + bass + noise * 0.8));
  }
  return { left, right };
}
