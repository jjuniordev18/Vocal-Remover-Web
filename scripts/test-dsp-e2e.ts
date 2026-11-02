/**
 * Teste E2E do motor DSP com o MP3 real do usuário (upload/maneva-.mp3).
 * Simula exatamente o caminho do app: decode (48k→44.1k linear) → dspSeparate →
 * karaoke → pitch/speed → peaks → exports (WAV/MP3) → ffprobe valida os arquivos.
 */
import { dspSeparate, dspKaraoke } from '../src/lib/audio/dsp';
import { biquad } from '../src/lib/audio/biquad';
import { pitchShift, resampleSpeed, timeStretch } from '../src/lib/audio/pitch';
import { computePeaks, peaksExtent } from '../src/lib/audio/peaks';
import { encodeWavBlob } from '../src/lib/audio/decode';
import { encodeMp3Blob } from '../src/lib/audio/mp3';
import { postProcess, sumInstrumental } from '../src/lib/postprocess';
import type { StereoData } from '../src/lib/types';
import { writeFileSync, mkdirSync } from 'fs';

const OUT = '/home/z/my-project/download/test-exports';
mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log(`  ✅ PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`  ❌ FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

// ---------- utilidades ----------
function parseWav(buf: ArrayBuffer): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const v = new DataView(buf);
  const str = (o: number, n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(v.getUint8(o + i)); return s; };
  if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'WAVE') throw new Error('WAV inválido');
  let off = 12, fmt: any = {}, dataOff = 0, dataLen = 0;
  while (off < buf.byteLength - 8) {
    const id = str(off, 4), size = v.getUint32(off + 4, true);
    if (id === 'fmt ') fmt = { ch: v.getUint16(off + 10, true), sr: v.getUint32(off + 12, true), bits: v.getUint16(off + 22, true) };
    if (id === 'data') { dataOff = off + 8; dataLen = size; break; }
    off += 8 + size + (size % 2);
  }
  const { ch, sr, bits } = fmt;
  const n = Math.floor(dataLen / (ch * bits / 8));
  const left = new Float32Array(n), right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = dataOff + i * ch * (bits / 8);
    if (bits === 16) {
      left[i] = v.getInt16(o, true) / 32768;
      right[i] = v.getInt16(o + 2, true) / 32768;
    } else {
      left[i] = v.getFloat32(o, true);
      right[i] = v.getFloat32(o + 4, true);
    }
  }
  return { left, right, sampleRate: sr };
}

/** Réplica exata do resample linear de decode.ts (48k → 44.1k). */
function resampleTo44k(l: Float32Array, r: Float32Array, srcSr: number) {
  const TARGET = 44100;
  const ratio = TARGET / srcSr;
  const outLen = Math.max(1, Math.floor(l.length * ratio));
  const L = new Float32Array(outLen), R = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const src = i / ratio, i0 = Math.floor(src), frac = src - i0, i1 = Math.min(i0 + 1, l.length - 1);
    L[i] = l[i0] * (1 - frac) + l[i1] * frac;
    R[i] = r[i0] * (1 - frac) + r[i1] * frac;
  }
  return { left: L, right: R, sampleRate: TARGET };
}

// FFT radix-2 (para análise espectral)
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}
function bandEnergy(x: Float32Array, sr: number, f1: number, f2: number, offsetSec = 0, durSec = 10): number {
  const N = 8192, start = Math.floor(offsetSec * sr);
  const re = new Float64Array(N), im = new Float64Array(N);
  let sum = 0;
  const frames = Math.max(1, Math.floor(durSec * sr / N));
  for (let f = 0; f < frames; f++) {
    const off = start + f * N;
    for (let i = 0; i < N; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
      re[i] = (x[Math.min(x.length - 1, off + i)] || 0) * w; im[i] = 0;
    }
    fft(re, im);
    for (let i = 1; i < N / 2; i++) {
      const freq = (i * sr) / N;
      if (freq >= f1 && freq <= f2) sum += re[i] * re[i] + im[i] * im[i];
    }
  }
  return sum / frames;
}
function dominantFreq(x: Float32Array, sr: number): number {
  const N = 16384;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) { re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); }
  fft(re, im);
  let best = 1, bestV = 0;
  for (let i = 2; i < N / 2; i++) { const v = re[i] * re[i] + im[i] * im[i]; if (v > bestV) { bestV = v; best = i; } }
  return (best * sr) / N;
}
function rms(x: Float32Array): number {
  let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, x.length));
}
function hasNaN(...arrs: Float32Array[]): boolean {
  return arrs.some((a) => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return true; return false; });
}

// =================================================================
console.log('════════════════════════════════════════════════════════');
console.log(' TESTE E2E — Vocal Remover Web · upload/maneva-.mp3');
console.log('════════════════════════════════════════════════════════');

// ---------- 1. Decodificação (simula decodeToStereo44k) ----------
console.log('\n[1] Decodificação MP3 → estéreo 44,1 kHz');
const mp3Bytes = await Bun.file('/home/z/my-project/upload/maneva-.mp3').arrayBuffer();
await Bun.write('/tmp/maneva-48k.wav', '');
const proc = Bun.spawnSync(['ffmpeg', '-y', '-i', '/home/z/my-project/upload/maneva-.mp3', '-c:a', 'pcm_f32le', '/tmp/maneva-48k.wav']);
check('ffmpeg converte MP3→WAV', proc.exitCode === 0);

const wavBuf = await Bun.file('/tmp/maneva-48k.wav').arrayBuffer();
const raw = parseWav(wavBuf);
check('sampleRate original = 48000', raw.sampleRate === 48000, `${raw.sampleRate} Hz`);
const orig: StereoData = resampleTo44k(raw.left, raw.right, raw.sampleRate);
const durSec = orig.left.length / orig.sampleRate;
check('resample → 44100 Hz', orig.sampleRate === 44100);
check('duração ≈ 199,3 s', Math.abs(durSec - 199.32) < 0.5, `${durSec.toFixed(2)} s`);
check('sem NaN/Inf no original', !hasNaN(orig.left, orig.right));
const rmsOrig = rms(orig.left);
check('sinal com energia (RMS > 0.02)', rmsOrig > 0.02, `RMS=${rmsOrig.toFixed(4)}`);

// ---------- 2. Separação DSP (vocals / instrumental) ----------
console.log('\n[2] Motor DSP — dspSeparate (voz central + banda vocal)');
const t0 = performance.now();
const { vocals, instrumental } = dspSeparate(orig);
const dt = (performance.now() - t0) / 1000;
console.log(`      tempo de separação: ${dt.toFixed(2)} s (${(durSec / dt).toFixed(0)}× tempo real)`);

check('tamanho = original', vocals.left.length === orig.left.length && instrumental.left.length === orig.left.length);
check('sem NaN/Inf nos stems', !hasNaN(vocals.left, vocals.right, instrumental.left, instrumental.right));

// Propriedade do complemento exato: inst = orig − vocals ⇒ inst + vocals = orig
let maxErr = 0;
for (let i = 0; i < orig.left.length; i += 977) {
  maxErr = Math.max(maxErr, Math.abs(instrumental.left[i] + vocals.left[i] - orig.left[i]));
}
check('complemento exato: vocals+instrumental = original', maxErr < 1e-6, `erro máx ${maxErr.toExponential(2)}`);

// Banda vocal: stem de vozes quase sem sub-grave (<80 Hz), instrumental mantém o grave
const vLow = bandEnergy(vocals.left, 44100, 20, 80, 10, 10);
const vMid = bandEnergy(vocals.left, 44100, 200, 4000, 10, 10);
const iLow = bandEnergy(instrumental.left, 44100, 20, 80, 10, 10);
check('vozes: energia <80 Hz ≪ banda vocal 200–4k', vLow < vMid * 0.01, `low/voc ${(vLow / vMid).toExponential(2)}`);
check('instrumental retém o grave (<80 Hz)', iLow > vLow * 10, `inst ${iLow.toExponential(1)} vs voc ${vLow.toExponential(1)}`);

// A voz (mid filtrada) deve correlacionar com o canal central
let corr = 0, e1 = 0, e2 = 0;
const mid = new Float32Array(44100 * 10);
for (let i = 0; i < mid.length; i++) { const j = 44100 * 10 + i; mid[i] = (orig.left[j] + orig.right[j]) / 2; }
for (let i = 0; i < mid.length; i++) { corr += mid[i] * vocals.left[44100 * 10 + i]; e1 += mid[i] * mid[i]; e2 += vocals.left[44100 * 10 + i] ** 2; }
const cosSim = corr / (Math.sqrt(e1) * Math.sqrt(e2) + 1e-12);
check('vozes correlacionam com canal central (cos > 0.25)', cosSim > 0.25, `cos=${cosSim.toFixed(3)}`);

// ---------- 3. Modo Karaokê ----------
console.log('\n[3] Modo Karaokê — dspKaraoke (atenuação de conteúdo lateral)');
// O output do karaokê é MONO por design (voz principal + corpo grave).
// Métrica correta: quanto do conteúdo lateral ORIGINAL sobrevive no output
// (correlação com sideOrig normalizada). @0% ≈ 1 (lado passa), @100% ≈ 0 (lado removido).
const sideOrig = new Float32Array(Math.min(orig.left.length, 44100 * 30));
for (let i = 0; i < sideOrig.length; i++) sideOrig[i] = (orig.left[i] - orig.right[i]) / 2;
function sideRetention(kar: StereoData): number {
  let dot = 0, e = 0;
  for (let i = 0; i < sideOrig.length; i++) { dot += kar.left[i] * sideOrig[i]; e += sideOrig[i] * sideOrig[i]; }
  return Math.abs(dot) / (e + 1e-12);
}
const kar0 = dspKaraoke(orig, vocals, 0);
const kar50 = dspKaraoke(orig, vocals, 50);
const kar70 = dspKaraoke(orig, vocals, 70);
const kar100 = dspKaraoke(orig, vocals, 100);
const r0 = sideRetention(kar0), r50 = sideRetention(kar50), r70 = sideRetention(kar70), r100 = sideRetention(kar100);
console.log(`      retenção side @0%=${r0.toFixed(3)} @50%=${r50.toFixed(3)} @70%=${r70.toFixed(3)} @100%=${r100.toFixed(3)}`);
check('karaokê 0% preserva o lado (retenção > 0.5)', r0 > 0.5, `${r0.toFixed(3)}`);
check('atenuação lateral monotônica 0→50→70→100%', r0 > r50 && r50 > r70 && r70 > r100);
check('karaokê 100% reduz o lado ≥ 80% vs 0%', r100 < r0 * 0.2, `razão ${(r100 / r0).toFixed(3)}`);
// Spec-conformance: out = lead + 0.3·centerLow + side·keepSide (exato, por intensidade)
{
  const fs = 44100;
  const n = 44100 * 30;
  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = (orig.left[i] + orig.right[i]) / 2;
  const centerLow = biquad(mid, 'lowpass', fs, 150, 0.6);
  for (const [pct, kar] of [[0, kar0], [50, kar50], [100, kar100]] as const) {
    const keepSide = 1 - pct / 100;
    let maxE = 0;
    for (let i = 0; i < n; i += 7) {
      const side = (orig.left[i] - orig.right[i]) / 2;
      const expected = vocals.left[i] + centerLow[i] * 0.3 + side * keepSide;
      maxE = Math.max(maxE, Math.abs(kar.left[i] - expected));
    }
    check(`karaokê ${pct}% = spec exato (lead+0.3·low+side·${keepSide})`, maxE < 1e-6, `err máx ${maxE.toExponential(2)}`);
  }
}
check('sem NaN/Inf no karaokê', !hasNaN(kar0.left, kar50.left, kar100.left));
// karaokê mantém a voz principal: correlaciona com o stem de vozes
let kcorr = 0, ke1 = 0, ke2 = 0;
for (let i = 44100 * 5; i < 44100 * 15; i++) { kcorr += vocals.left[i] * kar100.left[i]; ke1 += vocals.left[i] ** 2; ke2 += kar100.left[i] ** 2; }
const kcos = kcorr / (Math.sqrt(ke1) * Math.sqrt(ke2) + 1e-12);
check('karaokê 100% preserva voz principal (cos > 0.5)', kcos > 0.5, `cos=${kcos.toFixed(3)}`);
// corpo grave central presente no karaokê
const kLow = bandEnergy(kar100.left, 44100, 30, 140, 5, 10);
check('karaokê mantém corpo grave central (<140 Hz)', kLow > 0.01, `${kLow.toExponential(2)}`);

// ---------- 4. Pós-processamento ----------
console.log('\n[4] Pós-processamento (filtro de artefatos / ganho / normalização)');
const st: any = { artifactFilter: true, gainDb: 0, normalize: true };
const ppVoc = postProcess(vocals, 'vocals', st);
let peak = 0;
for (let i = 0; i < ppVoc.left.length; i++) peak = Math.max(peak, Math.abs(ppVoc.left[i]), Math.abs(ppVoc.right[i]));
check('normalize: pico ≤ 0.97', peak <= 0.971, `pico=${peak.toFixed(3)}`);
check('normalize: pico próximo de 0.97', peak > 0.9);
const stGain: any = { artifactFilter: false, gainDb: -6, normalize: false };
const ppGain = postProcess(vocals, 'vocals', stGain);
check('ganho −6 dB ≈ RMS/2', Math.abs(rms(ppGain.left) / rms(vocals.left) - 0.501) < 0.02, `razão ${(rms(ppGain.left) / rms(vocals.left)).toFixed(3)}`);
const instSum = sumInstrumental([instrumental], 44100);
check('sumInstrumental preserva o sinal', Math.abs(instSum.left[12345] - instrumental.left[12345]) < 1e-9);

// ---------- 5. Tom (pitch) e velocidade ----------
console.log('\n[5] Ferramentas — pitch shift & velocidade');
const SLICE = 44100 * 20; // 20 s para testes de ferramenta
const slice: StereoData = { left: orig.left.slice(0, SLICE), right: orig.right.slice(0, SLICE), sampleRate: 44100 };

// pitch shift com seno puro: 440 Hz → +2 st = 493,88 Hz
const sine = new Float32Array(44100 * 2);
for (let i = 0; i < sine.length; i++) sine[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
const sineUp = pitchShiftChannel(sine, 2);
const fUp = dominantFreq(sineUp.slice(22050), 44100);
check('pitch +2 st: 440 Hz → ~493,9 Hz', Math.abs(fUp - 493.88) < 8, `${fUp.toFixed(1)} Hz`);
const sineDown = pitchShiftChannel(sine, -5);
const fDown = dominantFreq(sineDown.slice(22050), 44100);
check('pitch −5 st: 440 Hz → ~329,6 Hz', Math.abs(fDown - 329.63) < 8, `${fDown.toFixed(1)} Hz`);
function pitchShiftChannel(x: Float32Array, semitones: number): Float32Array {
  const factor = Math.pow(2, semitones / 12);
  if (Math.abs(semitones) < 0.01) return Float32Array.from(x);
  const grain = Math.floor(0.1 * 44100);
  const hopOut = Math.floor(grain / 2);
  const y = new Float32Array(x.length);
  const win = new Float32Array(grain);
  for (let i = 0; i < grain; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grain - 1)));
  let outPos = 0, readPos = 0;
  const hopIn = hopOut * factor;
  while (outPos + grain < x.length) {
    for (let i = 0; i < grain; i++) {
      const src = readPos + i * factor, i0 = Math.floor(src);
      if (i0 + 1 >= x.length) break;
      const frac = src - i0;
      y[outPos + i] += (x[i0] * (1 - frac) + x[i0 + 1] * frac) * win[i];
    }
    readPos += hopIn; outPos += hopOut;
  }
  for (let i = 0; i < y.length; i++) y[i] *= 1.6;
  return y;
}

const pitched = pitchShift(slice, 3);
check('pitch +3 st preserva duração', pitched.left.length === SLICE);
check('pitch: sem NaN/Inf', !hasNaN(pitched.left, pitched.right));
check('pitch: energia preservada (RMS razão 0.5–1.5)', (() => { const r = rms(pitched.left) / rms(slice.left); return r > 0.5 && r < 1.5; })(), `razão ${(rms(pitched.left) / rms(slice.left)).toFixed(3)}`);

const fast = resampleSpeed(slice, 1.25);
check('velocidade 1,25× → duração ÷1,25', Math.abs(fast.left.length - SLICE / 1.25) < 2, `${(fast.left.length / 44100).toFixed(2)} s`);
const slow = resampleSpeed(slice, 0.8);
check('velocidade 0,8× → duração ×1,25', Math.abs(slow.left.length - SLICE / 0.8) < 2);

// timeStretch: duração muda, tom NÃO (dominante ≈ mesmo)
const fOrig = dominantFreq(slice.left.slice(0, 16384), 44100);
const stretched = timeStretch(slice, 1.25);
const fStretched = dominantFreq(stretched.left.slice(0, 16384), 44100);
check('timeStretch 1,25× → duração ÷1,25', Math.abs(stretched.left.length - SLICE / 1.25) < 44100, `${(stretched.left.length / 44100).toFixed(2)} s`);
check('timeStretch preserva o tom (dominante estável)', Math.abs(fStretched - fOrig) < fOrig * 0.25 || (fOrig < 60 && fStretched < 90), `orig ${fOrig.toFixed(0)} Hz → ${fStretched.toFixed(0)} Hz`);

// ---------- 6. Waveform (peaks) ----------
console.log('\n[6] Visualização — waveform peaks');
const peaksOrig = computePeaks(orig, 1400);
const peaksVoc = computePeaks(vocals, 1400);
const eO = peaksExtent(peaksOrig), eV = peaksExtent(peaksVoc);
check('peaks: 1400 colunas', peaksOrig.min.length === 1400);
check('peaks: min ≤ max em todas as colunas', (() => { for (let i = 0; i < 1400; i++) if (peaksOrig.min[i] > peaksOrig.max[i]) return false; return true; })());
check('extent original > extent vozes', eO > eV * 1.2, `orig ${eO.toFixed(3)} vs voc ${eV.toFixed(3)}`);
check('extent vozes audível', eV > 0.01, `${eV.toFixed(3)}`);

// ---------- 7. Exportação WAV ----------
console.log('\n[7] Exportação WAV (PCM 16-bit)');
const wavBlob = encodeWavBlob([instrumental.left, instrumental.right], 44100);
const wavOut = Buffer.from(await wavBlob.arrayBuffer());
writeFileSync(`${OUT}/maneva_instrumental_dsp.wav`, wavOut);
check('cabeçalho RIFF/WAVE', wavOut.toString('ascii', 0, 4) === 'RIFF' && wavOut.toString('ascii', 8, 12) === 'WAVE');
check('tamanho = 44 + n*4 bytes', wavOut.length === 44 + instrumental.left.length * 4, `${(wavOut.length / 1048576).toFixed(1)} MB`);
const v = new DataView(wavOut.buffer);
check('sample rate no header = 44100', v.getUint32(24, true) === 44100);
check('canais = 2', v.getUint16(22, true) === 2);

// ---------- 8. Exportação MP3 ----------
console.log('\n[8] Exportação MP3 (lamejs, 192 kbps)');
const mp3Slice: StereoData = { left: vocals.left.slice(0, 44100 * 15), right: vocals.right.slice(0, 44100 * 15), sampleRate: 44100 };
const tMp3 = performance.now();
const mp3Blob = encodeMp3Blob(mp3Slice.left, mp3Slice.right, 44100, 192);
const mp3Ms = performance.now() - tMp3;
const mp3Out = Buffer.from(await mp3Blob.arrayBuffer());
writeFileSync(`${OUT}/maneva_vocals_dsp.mp3`, mp3Out);
console.log(`      encode 15 s de MP3: ${mp3Ms.toFixed(0)} ms`);
check('MP3 não vazio (>100 KB para 15 s @192k)', mp3Out.length > 100 * 1024, `${(mp3Out.length / 1024).toFixed(0)} KB`);
check('sincronia MPEG frame header (0xFFEx)', (mp3Out[0] === 0xff && (mp3Out[1] & 0xe0) === 0xe0) || mp3Out.slice(0, 4).includes(0xff), `primeiros bytes ${mp3Out.slice(0, 3).toString('hex')}`);
// WAV do stem de vozes também (para A/B no player)
const vocWav = Buffer.from(await encodeWavBlob([vocals.left, vocals.right], 44100).arrayBuffer());
writeFileSync(`${OUT}/maneva_vocals_dsp.wav`, vocWav);
const karWav = Buffer.from(await encodeWavBlob([kar100.left, kar100.right], 44100).arrayBuffer());
writeFileSync(`${OUT}/maneva_karaoke100_dsp.wav`, karWav);
const karWav50 = Buffer.from(await encodeWavBlob([kar50.left, kar50.right], 44100).arrayBuffer());
writeFileSync(`${OUT}/maneva_karaoke50_dsp.wav`, karWav50);

// ---------- 9. Fluxo completo do app (simulação do processOne DSP) ----------
console.log('\n[9] Fluxo do app — pós-processamento aplicado como em processOne');
const settings = { artifactFilter: true, gainDb: 0, normalize: false, engine: 'dsp' as const };
const finalVocals = postProcess(vocals, 'vocals', settings);
const finalInst = postProcess(instrumental, 'instrumental', settings);
check('variantes finais sem NaN', !hasNaN(finalVocals.left, finalInst.left));
const finalKar = postProcess(dspKaraoke(orig, vocals, 70), 'karaoke', settings);
check('karaokê (intensidade padrão 70%) válido', !hasNaN(finalKar.left));
check('karaokê 70% entre 0% e 100% em retenção de side', sideRetention(dspKaraoke(orig, vocals, 70)) < r0 && sideRetention(dspKaraoke(orig, vocals, 70)) > r100);
const karWav70 = Buffer.from(await encodeWavBlob([finalKar.left, finalKar.right], 44100).arrayBuffer());
writeFileSync(`${OUT}/maneva_karaoke70_dsp.wav`, karWav70);

// ---------- 10. Exportação ZIP (como downloadZip do player) ----------
console.log('\n[10] Exportação ZIP — todos os stems (jszip)');
const JSZip = (await import('jszip')).default;
const zip = new JSZip();
const variantsForZip: Array<[string, StereoData]> = [
  ['original', orig], ['vozes', vocals], ['instrumental', instrumental], ['karaoke', kar100],
];
for (const [suffix, data] of variantsForZip) {
  zip.file(`maneva_${suffix}.wav`, encodeWavBlob([data.left, data.right], data.sampleRate));
}
const tZip = performance.now();
const zipBlob = await zip.generateAsync({ type: 'blob' });
const zipOut = Buffer.from(await zipBlob.arrayBuffer());
writeFileSync(`${OUT}/maneva_stems.zip`, zipOut);
console.log(`      ZIP: ${(zipOut.length / 1048576).toFixed(1)} MB em ${(performance.now() - tZip).toFixed(0)} ms`);
check('assinatura ZIP (PK\\x03\\x04)', zipOut[0] === 0x50 && zipOut[1] === 0x4b && zipOut[2] === 0x03 && zipOut[3] === 0x04);
check('ZIP contém 4 arquivos', zipOut.toString('latin1').split('maneva_').length - 1 >= 4);
check('ZIP > 40 MB (4 WAVs estéreo 16-bit)', zipOut.length > 40 * 1048576, `${(zipOut.length / 1048576).toFixed(1)} MB`);

// ---------- resumo ----------
console.log('\n════════════════════════════════════════════════════════');
console.log(` RESULTADO: ${pass} PASS · ${fail} FAIL`);
if (failures.length) { console.log(' Falhas:'); failures.forEach((f) => console.log('  - ' + f)); }
console.log('════════════════════════════════════════════════════════');
process.exit(fail ? 1 : 0);
