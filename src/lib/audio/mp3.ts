import { Mp3Encoder } from '@breezystack/lamejs';

/** Codifica 2 canais Float32 (-1..1) em MP3 usando lamejs. Processa em blocos de 1152 amostras. */
export function encodeMp3Blob(left: Float32Array, right: Float32Array, sampleRate: number, kbps: number): Blob {
  const encoder = new Mp3Encoder(2, sampleRate, kbps);
  const blockSize = 1152;
  const l16 = new Int16Array(blockSize);
  const r16 = new Int16Array(blockSize);
  const chunks: Uint8Array[] = [];

  const to16 = (v: number): number => {
    const s = Math.max(-1, Math.min(1, v));
    return s < 0 ? s * 0x8000 : s * 0x7fff;
  };

  for (let off = 0; off < left.length; off += blockSize) {
    const n = Math.min(blockSize, left.length - off);
    for (let i = 0; i < n; i++) {
      l16[i] = to16(left[off + i]);
      r16[i] = to16(right[off + i]);
    }
    const buf = encoder.encodeBuffer(l16.subarray(0, n), r16.subarray(0, n));
    if (buf.length > 0) chunks.push(new Uint8Array(buf));
  }
  const end = encoder.flush();
  if (end.length > 0) chunks.push(new Uint8Array(end));

  return new Blob(chunks as BlobPart[], { type: 'audio/mpeg' });
}
