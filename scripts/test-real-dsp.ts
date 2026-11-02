// Validação do motor DSP v3 no arquivo real do usuário (maneva-.mp3).
// Métricas práticas sem ground truth: retenção de bandas no instrumental,
// remoção de banda vocal central, correlações e null-test.
import { dspSeparateAsync, dspSeparateLegacyAsync } from '../src/lib/audio/dsp';
import { biquad } from '../src/lib/audio/biquad';

const F32 = '/tmp/maneva.f32';
const fs = 44100;

const raw = await Bun.file(F32).arrayBuffer();
const all = new Float32Array(raw);
const n = Math.floor(all.length / 2);
const L = all.slice(0, n * 2).filter((_, i) => i % 2 === 0) as Float32Array;
const R = all.slice(0, n * 2).filter((_, i) => i % 2 === 1) as Float32Array;
console.log(`Duração: ${(n / fs).toFixed(1)} s · amostras: ${n}`);

function rms(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}
function corr(a: Float32Array, b: Float32Array): number {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / (Math.sqrt(aa * bb) + 1e-12);
}
function bandRms(x: Float32Array, lo: number, hi: number): number {
  let y = biquad(x, 'highpass', fs, lo, 0.7);
  y = biquad(y, 'lowpass', fs, hi, 0.7);
  return rms(y);
}

// trecho central de 60 s para métricas estáveis (evita intro/fim)
const c0 = Math.floor(((n / fs) / 2 - 30) * fs);
const c1 = c0 + 60 * fs;
const seg = (x: Float32Array) => x.slice(c0, c1);

async function report(name: string, res: { vocals: { left: Float32Array; right: Float32Array }; instrumental: { left: Float32Array; right: Float32Array } }) {
  const vL = seg(res.vocals.left);
  const iL = seg(res.instrumental.left);
  const iR = seg(res.instrumental.right);
  const oL = seg(L);
  const oR = seg(R);
  // null test: inst + voc = original
  let maxNull = 0;
  for (let i = 0; i < iL.length; i += 997) {
    const d = Math.abs(iL[i] + vL[i] - oL[i]);
    if (d > maxNull) maxNull = d;
  }
  console.log(`\n== ${name} ==`);
  console.log(`RMS: orig ${(rms(oL)).toFixed(3)} · vozes ${(rms(vL)).toFixed(3)} · inst ${(rms(iL)).toFixed(3)}`);
  console.log(`corr(inst, orig): ${corr(iL, oL).toFixed(3)} · corr(vozes, orig): ${corr(vL, oL).toFixed(3)}`);
  console.log(`null test máx |inst+voz−orig|: ${maxNull.toExponential(1)}`);
  // banda vocal central (300–3.4k): quanto sobrou no instrumental
  const vocBandOrig = bandRms(oL, 300, 3400);
  const vocBandInst = bandRms(iL, 300, 3400);
  console.log(`banda vocal central no inst: ${(20 * Math.log10(vocBandInst / vocBandOrig)).toFixed(1)} dB vs original`);
  // grave e sides preservados
  console.log(`grave (<110 Hz) no inst: ${(20 * Math.log10(bandRms(iL, 20, 110) / bandRms(oL, 20, 110))).toFixed(1)} dB`);
  const sideO = seg(L.map((v, i) => v - R[i]) as Float32Array);
  const sideI = seg(res.instrumental.left.map((v, i) => v - res.instrumental.right[i]) as Float32Array);
  console.log(`side estéreo no inst: ${(20 * Math.log10(rms(sideI) / rms(sideO))).toFixed(1)} dB`);
  // conteúdo estéreo preservado no vocal? (voz deve ser quasi-mono)
  const sideV = seg(res.vocals.left.map((v, i) => v - res.vocals.right[i]) as Float32Array);
  console.log(`side estéreo nas vozes: ${(20 * Math.log10(rms(sideV) / rms(sideO) + 1e-12)).toFixed(1)} dB (deve ser bem < 0)`);
}

const t0 = Date.now();
const legacy = await dspSeparateLegacyAsync({ left: L, right: R, sampleRate: fs });
console.log(`\n(legacy: ${((Date.now() - t0) / 1000).toFixed(2)} s)`);
await report('MOTOR ANTIGO (crossover)', legacy);

const t1 = Date.now();
const v3 = await dspSeparateAsync({ left: L, right: R, sampleRate: fs });
console.log(`\n(v3: ${((Date.now() - t1) / 1000).toFixed(2)} s)`);
await report('MOTOR NOVO v3', v3);

// salva stems do v3 para inspeção (wav 16b via ffmpeg depois)
import { writeFileSync } from 'node:fs';
const inter = new Float32Array(n * 4);
for (let i = 0; i < n; i++) {
  inter[i * 4] = v3.vocals.left[i];
  inter[i * 4 + 1] = v3.vocals.right[i];
  inter[i * 4 + 2] = v3.instrumental.left[i];
  inter[i * 4 + 3] = v3.instrumental.right[i];
}
writeFileSync('/tmp/maneva_v3_stems.f32', Buffer.from(inter.buffer, 0, inter.byteLength));
const sz = (await Bun.file('/tmp/maneva_v3_stems.f32').size);
console.log(`\nstems salvos em /tmp/maneva_v3_stems.f32 (${(sz / 1048576).toFixed(1)} MB, esperado ${((n * 16) / 1048576).toFixed(1)} MB)`);
