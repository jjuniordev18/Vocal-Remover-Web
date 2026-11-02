// Valida pitchShift + timeStretch do TS real (cópia exata de src/lib/audio/pitch.ts)
// sobre o segmento vocal real e salva para comparação com a réplica Python.
const fs = require('fs');

// ===== cópia exata de src/lib/audio/pitch.ts =====
function pitchShiftChannel(x, semitones) {
  const factor = Math.pow(2, semitones / 12);
  if (Math.abs(semitones) < 0.01) return Float32Array.from(x);
  const grain = Math.floor(0.1 * 44100);
  const hopOut = Math.floor(grain / 2);
  const y = new Float32Array(x.length);
  const win = new Float32Array(grain);
  for (let i = 0; i < grain; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grain - 1)));
  let outPos = 0;
  let readPos = 0;
  const hopIn = hopOut * factor;
  while (outPos + grain < x.length) {
    for (let i = 0; i < grain; i++) {
      const src = readPos + i * factor;
      const i0 = Math.floor(src);
      if (i0 + 1 >= x.length) break;
      const frac = src - i0;
      const s = x[i0] * (1 - frac) + x[i0 + 1] * frac;
      y[outPos + i] += s * win[i];
    }
    readPos += hopIn;
    outPos += hopOut;
  }
  for (let i = 0; i < y.length; i++) y[i] *= 1.6;
  return y;
}
function resampleSpeed(data, speed) {
  const n = data.length;
  const outLen = Math.max(1, Math.floor(n / speed));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const src = i * speed;
    const i0 = Math.floor(src);
    const i1 = Math.min(i0 + 1, n - 1);
    const frac = src - i0;
    out[i] = data[i0] * (1 - frac) + data[i1] * frac;
  }
  return out;
}
function timeStretch(x, speed) {
  const resampled = resampleSpeed(x, speed);
  const corr = -12 * Math.log2(speed);
  return pitchShiftChannel(resampled, corr);
}
// ===== fim da cópia =====

// carrega segmento vocal real (30s–40s) gravado pelo Python
const raw = fs.readFileSync('/tmp/seg_vocals.f32');
const seg = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
console.log('seg:', seg.length, 'amostras');

const up = pitchShiftChannel(seg, 2);
const ts = timeStretch(seg, 1.25);

fs.writeFileSync('/tmp/pitch_up_ts.f32', Buffer.from(up.buffer, up.byteOffset, up.byteLength));
fs.writeFileSync('/tmp/timestretch_ts.f32', Buffer.from(ts.buffer, ts.byteOffset, ts.byteLength));
console.log('OK: pitch_up_ts.f32 e timestretch_ts.f32 gravados');
