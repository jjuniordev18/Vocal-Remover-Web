// Teste do motor DSP v3 com ground truth sintético.
// Mix conhecido: voz central NÃO repetitiva + baixo/bateria centrais REPETITIVOS
// + pad estéreo espalhado. Mede SDR de cada stem para o motor antigo (crossover)
// e o novo (coerência + REPET).
import { dspSeparateAsync, dspSeparateLegacyAsync } from '../src/lib/audio/dsp';
import { biquad } from '../src/lib/audio/biquad';

const fs = 44100;
const DUR = 24;
const n = fs * DUR;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ------------------------------------------------------------ componentes GT
const voc = new Float32Array(n);
const bass = new Float32Array(n);
const snare = new Float32Array(n);
const padL = new Float32Array(n);
const padR = new Float32Array(n);

const rand = rng(20260101);

// Voz: melodia pseudo-aleatória (notas de 0,75 s — NÃO alinhada ao loop de 0,5 s
// do baixo), vibrato, frases com pausas. Centralizada (L = R).
const melodyLen = 11;
const melody = Array.from({ length: melodyLen }, () => 220 * Math.pow(2, rand() * 1.58)); // 220–660 Hz
for (let phrase = 0; phrase * 3.0 < DUR; phrase++) {
  const pFrom = Math.floor(phrase * 3.0 * fs);
  const pTo = Math.min(n, Math.floor((phrase * 3.0 + 2.5) * fs)); // 0,5 s de pausa
  for (let note = 0; ; note++) {
    const nFrom = pFrom + Math.floor(note * 0.75 * fs);
    if (nFrom >= pTo) break;
    const nTo = Math.min(pTo, nFrom + Math.floor(0.72 * fs));
    const f0 = melody[(phrase * 5 + note) % melodyLen];
    for (let i = nFrom; i < nTo; i++) {
      const t = (i - nFrom) / fs;
      const tt = i / fs;
      const env = Math.min(1, t / 0.05) * Math.min(1, (nTo - i) / fs / 0.08);
      const vib = 1 + 0.02 * Math.sin(2 * Math.PI * 5.5 * tt);
      const ph = 2 * Math.PI * f0 * vib * t;
      // fundamental + harmônicos (timbre voz)
      const s =
        Math.sin(ph) +
        0.5 * Math.sin(2 * ph) +
        0.25 * Math.sin(3 * ph) +
        0.12 * Math.sin(4 * ph) +
        0.07 * Math.sin(5 * ph);
      voc[i] = 0.32 * env * s;
    }
  }
}

// Baixo: loop de 0,5 s (padrão de 4 notas de 0,125 s), centralizado, contínuo
const bassPat = [55, 55, 73.42, 82.41];
for (let i = 0; i < n; i++) {
  const t = i / fs;
  const step = Math.floor(t / 0.125) % 4;
  const f = bassPat[step];
  const ts = t % 0.125;
  const env = Math.min(1, ts / 0.005) * Math.exp(-ts * 6);
  bass[i] = 0.55 * env * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t) + 0.15 * Math.sin(6 * Math.PI * f * t));
}

// Caixa: burst de ruído a cada 0,5 s (repetitivo), centralizado
const rSn = rng(777);
for (let hit = 0; hit * 0.5 < DUR; hit++) {
  const from = Math.floor(hit * 0.5 * fs);
  const to = Math.min(n, from + Math.floor(0.12 * fs));
  for (let i = from; i < to; i++) {
    const t = (i - from) / fs;
    const env = Math.exp(-t * 35);
    const tone = 0.4 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 30);
    snare[i] = 0.5 * env * (rSn() * 2 - 1) + tone;
  }
}

// Pad estéreo: ruído independente L/R (espalhado, sem centro)
const rPL = rng(4242);
const rPR = rng(9999);
for (let i = 0; i < n; i++) {
  padL[i] = 0.45 * (rPL() * 2 - 1);
  padR[i] = 0.45 * (rPR() * 2 - 1);
}

// ------------------------------------------------------------ mix
const mixL = new Float32Array(n);
const mixR = new Float32Array(n);
for (let i = 0; i < n; i++) {
  mixL[i] = voc[i] + bass[i] + snare[i] + padL[i];
  mixR[i] = voc[i] + bass[i] + snare[i] + padR[i];
}
let peak = 0;
for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(mixL[i]), Math.abs(mixR[i]));
const g = 0.9 / peak;
for (let i = 0; i < n; i++) {
  mixL[i] *= g;
  mixR[i] *= g;
}

// ------------------------------------------------------------ métricas
function energy(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return s;
}
function sdr(ref: Float32Array, est: Float32Array): number {
  let eref = 0, eerr = 0;
  for (let i = 0; i < ref.length; i++) {
    const e = est[i] - ref[i];
    eref += ref[i] * ref[i];
    eerr += e * e;
  }
  return 10 * Math.log10((eref + 1e-12) / (eerr + 1e-12));
}
/** SDR com ganho ótimo (mede ISOLAMENTO, não loudness — máscaras atenuam). */
function sdrGain(ref: Float32Array, est: Float32Array): number {
  let dot = 0, eest = 0;
  for (let i = 0; i < ref.length; i++) {
    dot += est[i] * ref[i];
    eest += est[i] * est[i];
  }
  const g = dot / (eest + 1e-12);
  let eref = 0, eerr = 0;
  for (let i = 0; i < ref.length; i++) {
    const r = est[i] * g;
    const e = r - ref[i];
    eref += ref[i] * ref[i];
    eerr += e * e;
  }
  return 10 * Math.log10((eref + 1e-12) / (eerr + 1e-12));
}
function bandRms(x: Float32Array, lo: number, hi: number): number {
  let y = biquad(x, 'highpass', fs, lo, 0.7);
  y = biquad(y, 'lowpass', fs, hi, 0.7);
  return Math.sqrt(energy(y) / y.length);
}

const vocMonoGT = voc; // GT central (L=R)

// Projeção do erro: com qual componente GT o erro se parece (cosseno)?
function errDiag(name: string, err: Float32Array, comps: Array<[string, Float32Array]>) {
  let e2 = 0;
  for (let i = 0; i < err.length; i++) e2 += err[i] * err[i];
  const parts: string[] = [];
  for (const [cn, c] of comps) {
    let dot = 0;
    let c2 = 0;
    for (let i = 0; i < err.length; i++) {
      dot += err[i] * c[i];
      c2 += c[i] * c[i];
    }
    parts.push(`${cn}: ${((100 * Math.abs(dot)) / (Math.sqrt(e2 * c2) + 1e-12)).toFixed(0)}%`);
  }
  console.log(`  erro (${name}) correlaciona com → ${parts.join(' | ')}`);
}

async function evaluate(name: string, res: { vocals: { left: Float32Array; right: Float32Array }; instrumental: { left: Float32Array; right: Float32Array } }) {
  const vocEst = new Float32Array(n);
  for (let i = 0; i < n; i++) vocEst[i] = (res.vocals.left[i] + res.vocals.right[i]) / 2;
  const instGTL = new Float32Array(n);
  const instGTR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    instGTL[i] = bass[i] + snare[i] + padL[i];
    instGTR[i] = bass[i] + snare[i] + padR[i];
  }
  const sdrV = sdrGain(vocMonoGT, vocEst);
  const sdrI = Math.max(sdrGain(instGTL, res.instrumental.left), sdrGain(instGTR, res.instrumental.right));
  const sdrVraw = sdr(vocMonoGT, vocEst);
  console.log(`  (SDR bruto vozes: ${sdrVraw.toFixed(1)} dB — diferença = atenuação de máscara)`);
  // vazamentos específicos
  const bassLeakVoc = 20 * Math.log10((bandRms(vocEst, 60, 220) + 1e-9) / (bandRms(vocMonoGT, 60, 220) + 1e-9));
  const snareLeakVoc = 20 * Math.log10((bandRms(vocEst, 3000, 12000) + 1e-9) / (bandRms(vocMonoGT, 3000, 12000) + 1e-9));
  const bassInInst = 20 * Math.log10((bandRms(res.instrumental.left, 40, 130) + 1e-9) / (bandRms(instGTL, 40, 130) + 1e-9));
  console.log(`\n== ${name} ==`);
  console.log(`SDR vozes        : ${sdrV.toFixed(1)} dB`);
  console.log(`SDR instrumental : ${sdrI.toFixed(1)} dB`);
  console.log(`Vazamento grave na voz (60–220 Hz): ${bassLeakVoc > -99 ? '+' : ''}${bassLeakVoc.toFixed(1)} dB`);
  console.log(`Vazamento caixa na voz (3–12 kHz) : ${snareLeakVoc > -99 ? '+' : ''}${snareLeakVoc.toFixed(1)} dB`);
  console.log(`Grave preservado no inst (40–130 Hz): ${bassInInst.toFixed(1)} dB`);

  // diagnóstico do erro
  const errV = new Float32Array(n);
  const errI = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    errV[i] = vocEst[i] - vocMonoGT[i];
    errI[i] = res.instrumental.left[i] - instGTL[i];
  }
  errDiag('vozes', errV, [
    ['-voz(comida)', voc.map((v) => -v)],
    ['baixo', bass],
    ['caixa', snare],
    ['padL', padL],
  ]);
  errDiag('inst', errI, [
    ['voz(vazou)', voc],
    ['baixo', bass],
    ['caixa', snare],
    ['padL', padL],
  ]);
  return { sdrV, sdrI };
}

// ------------------------------------------------------------ roda
const src = { left: mixL, right: mixR, sampleRate: fs };

const t0 = Date.now();
const legacy = await dspSeparateLegacyAsync(src);
const tLegacy = (Date.now() - t0) / 1000;
console.log(`\n(crossover antigo: ${tLegacy.toFixed(2)} s para ${DUR}s de áudio)`);
await evaluate('MOTOR ANTIGO (crossover mid/side)', legacy);

const t1 = Date.now();
const v3 = await dspSeparateAsync(src);
const tV3 = (Date.now() - t1) / 1000;
console.log(`\n(v3 STFT: ${tV3.toFixed(2)} s para ${DUR}s de áudio → ~${((tV3 / DUR) * 199).toFixed(0)} s para 199 s)`);
await evaluate('MOTOR NOVO v3 (coerência + REPET)', v3);

// --- isolação: qual estágio come a voz?
const cohOnly = await dspSeparateAsync(src, { useRepet: false });
await evaluate('v3 só COERÊNCIA (sem REPET)', cohOnly);
const repOnly = await dspSeparateAsync(src, { useCoherence: false });
await evaluate('v3 só REPET (sem coerência)', repOnly);

// --- isolação por componente do mix: sem caixa / sem baixo
async function miniMix(name: string, cL: Float32Array, cR: Float32Array, gtBand: [number, number]) {
  const mixL2 = new Float32Array(n);
  const mixR2 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mixL2[i] = voc[i] + cL[i];
    mixR2[i] = voc[i] + cR[i];
  }
  const src2 = { left: mixL2, right: mixR2, sampleRate: fs };
  const r = await dspSeparateAsync(src2);
  const vocEst2 = new Float32Array(n);
  for (let i = 0; i < n; i++) vocEst2[i] = (r.vocals.left[i] + r.vocals.right[i]) / 2;
  const sdrV = sdr(vocMonoGT, vocEst2);
  const sdrI = Math.max(sdr(cL, r.instrumental.left), sdr(cR, r.instrumental.right));
  const leak = 20 * Math.log10((bandRms(vocEst2, gtBand[0], gtBand[1]) + 1e-9) / (bandRms(vocMonoGT, gtBand[0], gtBand[1]) + 1e-9));
  console.log(`${name}: SDR_voz=${sdrV.toFixed(1)} dB | SDR_inst=${sdrI.toFixed(1)} dB | comp-na-voz=${leak > -99 ? '+' : ''}${leak.toFixed(1)} dB`);
}
{
  console.log('\n== micro-misturas (stereo correto) ==');
  await miniMix('voz + caixa', snare, snare, [3000, 12000]);
  await miniMix('voz + baixo', bass, bass, [60, 220]);
  await miniMix('voz + pad', padL, padR, [3000, 12000]);
  // mix completo sem pad (tudo centralizado)
  const mixL3 = new Float32Array(n);
  const mixR3 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mixL3[i] = voc[i] + bass[i] + snare[i];
    mixR3[i] = voc[i] + bass[i] + snare[i];
  }
  const r3 = await dspSeparateAsync({ left: mixL3, right: mixR3, sampleRate: fs });
  const ve3 = new Float32Array(n);
  for (let i = 0; i < n; i++) ve3[i] = (r3.vocals.left[i] + r3.vocals.right[i]) / 2;
  console.log(`voz + baixo + caixa (sem pad): SDR_voz=${sdr(vocMonoGT, ve3).toFixed(1)} dB`);
}
{
  const mixL2 = new Float32Array(n);
  const mixR2 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mixL2[i] = voc[i] + snare[i] + padL[i];
    mixR2[i] = voc[i] + snare[i] + padR[i];
  }
  const src2 = { left: mixL2, right: mixR2, sampleRate: fs };
  const r = await dspSeparateAsync(src2);
  const vocEst2 = new Float32Array(n);
  for (let i = 0; i < n; i++) vocEst2[i] = (r.vocals.left[i] + r.vocals.right[i]) / 2;
  console.log(`== v3 completo, mix SEM BAIXO: SDR vozes = ${sdr(vocMonoGT, vocEst2).toFixed(1)} dB ==`);
}

// Complementaridade: inst + voc = original (exato no v3)
let maxDiff = 0;
for (let i = 0; i < n; i++) {
  const d = Math.abs(v3.instrumental.left[i] + v3.vocals.left[i] - mixL[i]);
  if (d > maxDiff) maxDiff = d;
}
console.log(`\nComplementaridade v3: máx |inst + voz − original| = ${maxDiff.toExponential(2)}`);
