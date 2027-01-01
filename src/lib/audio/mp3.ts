import { Mp3Encoder } from '@breezystack/lamejs';
import { EncodeCancelledError, yieldToEventLoop, type EncodeHooks } from './decode';

export type { EncodeHooks };
export { EncodeCancelledError };

const BLOCK_SIZE = 1152; // amostras por frame MP3 (lamejs)

const to16 = (v: number): number => {
  const s = Math.max(-1, Math.min(1, v));
  return s < 0 ? s * 0x8000 : s * 0x7fff;
};

function encodeRange(
  encoder: Mp3Encoder,
  left: Float32Array,
  right: Float32Array,
  from: number,
  to: number,
  l16: Int16Array,
  r16: Int16Array,
  chunks: Uint8Array[]
): void {
  for (let off = from; off < to; off += BLOCK_SIZE) {
    const n = Math.min(BLOCK_SIZE, to - off);
    for (let i = 0; i < n; i++) {
      l16[i] = to16(left[off + i]);
      r16[i] = to16(right[off + i]);
    }
    const buf = encoder.encodeBuffer(l16.subarray(0, n), r16.subarray(0, n));
    if (buf.length > 0) chunks.push(new Uint8Array(buf));
  }
}

function joinChunks(chunks: Uint8Array[]): ArrayBuffer {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

/** Codifica 2 canais Float32 (-1..1) em MP3 usando lamejs. Processa em blocos de 1152 amostras. */
export function encodeMp3Blob(left: Float32Array, right: Float32Array, sampleRate: number, kbps: number): Blob {
  const encoder = new Mp3Encoder(2, sampleRate, kbps);
  const chunks: Uint8Array[] = [];
  encodeRange(encoder, left, right, 0, left.length, new Int16Array(BLOCK_SIZE), new Int16Array(BLOCK_SIZE), chunks);
  const end = encoder.flush();
  if (end.length > 0) chunks.push(new Uint8Array(end));
  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}

/**
 * MP3 em blocos maiores, devolvendo ArrayBuffer (transferível do worker para
 * a thread principal). Entre blocos: reporta progresso real (amostras
 * codificadas / total), checa cancelamento e cede o event loop para a
 * mensagem de cancelar chegar. É o caminho usado pelo worker de exportação.
 */
export async function encodeMp3ArrayBuffer(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  kbps: number,
  hooks: EncodeHooks = {}
): Promise<ArrayBuffer> {
  if (left.length === 0) throw new Error('Áudio vazio — nada para exportar em MP3.');
  const encoder = new Mp3Encoder(2, sampleRate, kbps);
  const l16 = new Int16Array(BLOCK_SIZE);
  const r16 = new Int16Array(BLOCK_SIZE);
  const chunks: Uint8Array[] = [];

  const BLOCKS_PER_YIELD = 64; // 64 frames ≈ 1,7 s de áudio a 44,1 kHz
  const step = BLOCK_SIZE * BLOCKS_PER_YIELD;
  for (let from = 0; from < left.length; from += step) {
    if (hooks.isCancelled?.()) throw new EncodeCancelledError();
    const to = Math.min(left.length, from + step);
    encodeRange(encoder, left, right, from, to, l16, r16, chunks);
    hooks.onProgress?.(to / left.length);
    if (to < left.length) await yieldToEventLoop();
  }
  if (hooks.isCancelled?.()) throw new EncodeCancelledError();
  const end = encoder.flush();
  if (end.length > 0) chunks.push(new Uint8Array(end));
  return joinChunks(chunks);
}
