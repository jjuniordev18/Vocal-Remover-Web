// Análise por banda dos stems v3 no arquivo real — localiza vazamento de side
import { biquad } from '../src/lib/audio/biquad';

const fs = 44100;
const raw = await Bun.file('/tmp/maneva_v3_stems.f32').arrayBuffer();
const all = new Float32Array(raw);
const n = all.length / 4;
const vocL = new Float32Array(n), vocR = new Float32Array(n), insL = new Float32Array(n), insR = new Float32Array(n);
for (let i = 0; i < n; i++) {
  vocL[i] = all[i * 4]; vocR[i] = all[i * 4 + 1];
  insL[i] = all[i * 4 + 2]; insR[i] = all[i * 4 + 3];
}
const c0 = Math.floor(((n / fs) / 2 - 30) * fs);
const c1 = c0 + 60 * fs;
const seg = (x: Float32Array) => x.slice(c0, c1);

function rms(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}
function band(x: Float32Array, lo: number, hi: number): Float32Array {
  let y = biquad(x, 'highpass', fs, lo, 0.7);
  y = biquad(y, 'lowpass', fs, hi, 0.7);
  return y;
}
function side(xL: Float32Array, xR: Float32Array): Float32Array {
  const s = new Float32Array(xL.length);
  for (let i = 0; i < xL.length; i++) s[i] = xL[i] - xR[i];
  return s;
}
const sideO = side(seg(vocL).map((v, i) => v + insL[i]), seg(vocR).map((v, i) => v + insR[i]));
const sideV = side(vocL, vocR);
const sideI = side(insL, insR);
const midV = seg(vocL).map((v, i) => (v + vocR[i]) / 2);

console.log('Faixa        | side nas vozes | side no inst | (dB vs side do mix)');
for (const [nm, lo, hi] of [['sub 20-90', 20, 90], ['grave 90-250', 90, 250], ['médio 250-1k', 250, 1000], ['vocal 1-4k', 1000, 4000], ['agudo 4-12k', 4000, 12000]] as Array<[string, number, number]>) {
  const so = rms(band(sideO, lo, hi));
  const sv = rms(band(sideV, lo, hi));
  const si = rms(band(sideI, lo, hi));
  console.log(`${nm.padEnd(12)} | ${(20 * Math.log10(sv / so + 1e-12)).toFixed(1).padStart(6)} dB    | ${(20 * Math.log10(si / so + 1e-12)).toFixed(6).padStart(6)} dB`);
}
console.log(`\nmono (mid) das vozes por RMS total: ${(rms(midV)).toFixed(3)} · RMS L: ${rms(seg(vocL)).toFixed(3)}`);
// correlação L-R das vozes (1 = mono de verdade)
let ab = 0, aa = 0, bb = 0;
const Lv = seg(vocL), Rv = seg(vocR);
for (let i = 0; i < Lv.length; i++) { ab += Lv[i] * Rv[i]; aa += Lv[i] * Lv[i]; bb += Rv[i] * Rv[i]; }
console.log(`correlação L↔R nas vozes: ${(ab / (Math.sqrt(aa * bb) + 1e-12)).toFixed(3)}`);
