import type { StereoData } from '@/lib/types';
import { biquad, biquadInPlace, createBiquadFilter } from './biquad';

export interface DspResult {
  vocals: StereoData;
  instrumental: StereoData;
}

export interface AsyncDspOpts {
  onProgress?: (pct: number) => void;
  shouldStop?: () => boolean | null | 'cancel' | 'pause';
  /** Mantido por compatibilidade; o motor v3 controla os blocos internamente. */
  chunkSec?: number;
  /** Hooks de experimento (testes A/B internos). */
  useRepet?: boolean;
  useCoherence?: boolean;
}

/** Cede a thread para a UI respirar entre blocos. */
const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

// ============================================================================
// FFT radix-2 iterativa, in-place, tabelas pré-computadas
// ============================================================================

class FFT {
  readonly n: number;
  private readonly rev: Uint32Array;
  private readonly cosT: Float32Array;
  private readonly sinT: Float32Array;

  constructor(n: number) {
    const levels = Math.round(Math.log2(n));
    if (1 << levels !== n) throw new Error('FFT: tamanho deve ser potência de 2');
    this.n = n;
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let j = 0, x = i; j < levels; j++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = r;
    }
    this.cosT = new Float32Array(n / 2);
    this.sinT = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cosT[i] = Math.cos((2 * Math.PI * i) / n);
      this.sinT[i] = Math.sin((2 * Math.PI * i) / n);
    }
  }

  forward(re: Float32Array, im: Float32Array): void {
    const n = this.n;
    const rev = this.rev;
    const cosT = this.cosT;
    const sinT = this.sinT;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const c = cosT[k];
          const s = -sinT[k];
          const jh = j + half;
          const tre = re[jh] * c - im[jh] * s;
          const tim = re[jh] * s + im[jh] * c;
          re[jh] = re[j] - tre;
          im[jh] = im[j] - tim;
          re[j] += tre;
          im[j] += tim;
        }
      }
    }
  }

  /** IFFT in-place (truque re⇄im), escala 1/n aplicada. */
  inverse(re: Float32Array, im: Float32Array): void {
    this.forward(im, re);
    const inv = 1 / this.n;
    for (let i = 0; i < this.n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }
}

// ============================================================================
// Motor v3 — máscara espectral de coerência + REPET-SIM
// ============================================================================

/** Peso de banda vocal: 0 <90 Hz, rampa até 220 Hz, 1 até 7,5 kHz, 0 em 13 kHz. */
function bandWeight(f: number): number {
  const smooth = (a: number, b: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return smooth(90, 220, f) * (1 - smooth(7500, 13000, f));
}

// Parâmetros do REPET-SIM (supressão de fundo repetitivo)
const DESC_BANDS = 24; // bandas log para medir similaridade entre frames
const RING = 512; // janela de busca: ~12 s de frames
const SIM_STEP = 2; // varre candidatos de 2 em 2 frames
const SIM_GAP = 26; // gap mínimo ~0,6 s: não compara o frame com a própria nota
const SIM_GATE = 0.6; // similaridade mínima (cosseno) p/ considerar "repetido"
const SIM_K = 8; // nº de frames similares usados na média aparada
const REPET_BETA = 0.9; // <1 = preserva mais a voz; >1 = remove mais fundo

/**
 * Motor DSP v3 (sem IA): separação espectral com dois critérios independentes.
 *
 * 1. COERÊNCIA DE CENTRO — em cada bin da STFT compara-se L e R:
 *    c = 2·|L·R*| / (|L|²+|R|²). A voz lead é gravada no centro (L≈R, c≈1);
 *    guitarras/pads/backings espalhados têm c baixo. A máscara vocal é
 *    W(f)·c² (W = banda vocal 90 Hz–13 kHz), suavizada no tempo.
 *
 * 2. REPET-SIM (fundo repetitivo) — bateria, baixo e riffs se REPETEM; a voz
 *    é única. Para cada frame busca-se os K frames mais parecidos (cosseno de
 *    24 bandas log) numa janela de ~12 s e tira-se uma média aparada das
 *    magnitudes espectrais: o que se repete é fundo (fica no instrumental);
 *    o que excede esse fundo é voz. Um portão de novidade (similaridade
 *    mínima) desliga a subtração em passagens sem repetição — protegendo
 *    vocal sustentado/solo.
 *
 * A máscara final M(f,t) é aplicada IGUAL em L e R e o instrumental é a
 * subtração exata amostra a amostra: inst = original − vozes. Assim os stems
 * são complementares e todo conteúdo centralizado que se repete (baixo,
 * caixa, piano) volta para o instrumental em vez de contaminar a voz — a
 * falha do motor antigo de crossover.
 */
export async function dspSeparateAsync(
  src: StereoData,
  opts: AsyncDspOpts = {},
): Promise<DspResult> {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  // Áudio muito curto: STFT/REPET não têm contexto — usa o crossover simples.
  if (n < 8192) return dspSeparateLegacyAsync(src, opts);

  const N = 4096;
  const H = 1024; // 75% de overlap → WOLA constante

  const vocL = new Float32Array(n);
  const vocR = new Float32Array(n);

  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const WOLA = 2 / 3; // Σ Hann² com hop N/4 = 1,5 → normalização 2/3

  const half = N / 2 + 1;
  const binHz = fs / N;

  const Wtab = new Float32Array(half);
  for (let k = 0; k < half; k++) Wtab[k] = bandWeight(k * binHz);

  // Banda analisada pelo REPET-SIM: 70 Hz – 12 kHz
  const B0 = Math.max(1, Math.round(70 / binHz));
  const B1 = Math.min(half - 1, Math.round(12000 / binHz));
  const NB = B1 - B0 + 1;

  // Bandas log do descritor de similaridade (70 Hz → 12 kHz)
  const bandOfBin = new Uint8Array(NB);
  {
    const fLo = 70;
    const fHi = 12000;
    let b = 0;
    for (let o = 0; o < NB; o++) {
      const f = (B0 + o) * binHz;
      const pos = Math.log(Math.max(f, fLo + 1e-6) / fLo) / Math.log(fHi / fLo);
      const bi = Math.min(DESC_BANDS - 1, Math.floor(pos * DESC_BANDS));
      bandOfBin[o] = bi;
      if (bi > b) b = bi;
    }
  }

  const ring = new Float32Array(RING * NB); // magnitudes do mid por frame
  const desc = new Float32Array(RING * DESC_BANDS); // descritor normalizado por frame
  const bandE = new Float32Array(DESC_BANDS);
  const dt = new Float32Array(DESC_BANDS);

  const cSm = new Float32Array(half); // coerência suavizada por bin
  // Acumuladores EMA do espectro cruzado p/ coerência sem viés de frame único:
  // conteúdo centrado soma em fase (coerência → 1); ruído independente soma
  // como passeio aleatório (coerência → ~1/√N_eff, removida pela correção).
  const COH_ALPHA = 0.12; // N_eff ≈ 8 frames (~190 ms)
  const COH_BIAS = 0.24; // viés esperado p/ sinais independentes com N_eff≈8
  const xAccRe = new Float32Array(half);
  const xAccIm = new Float32Array(half);
  const pAcc = new Float32Array(half);
  // Cue de largura de pan (insensível ao viés da coerência): potência side vs
  // mid por bin com EMA de POTÊNCIAS (razão de esperanças ≈ insesgada).
  // Voz central: side≈0 → fator 1. Conteúdo espalhado (pads, pratos):
  // E|side|² ≈ E|mid|² → forte supressão, instantânea.
  const SIDE_ALPHA = 0.15;
  const SIDE_GAMMA = 14;
  const SIDE_THR = 0.05;
  const sAcc = new Float32Array(half);
  const mAcc = new Float32Array(half);

  const fft = new FFT(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);

  const M = Math.floor(n / H) + 1;
  if (process.env.DSP_DEBUG) console.error("[dsp v3] EMA coerência ativa, bias =", 0.24);
  const MIN_HIST = SIM_GAP + SIM_K * SIM_STEP + 4; // mín. de histórico p/ REPET
  let lastYield = performance.now();

  for (let t = 0; t < M; t++) {
    const st = t * H - N; // início do frame (negativo = zero-pad lógico)

    // Análise: janela + empacota L + iR (uma FFT para os dois canais)
    for (let i = 0; i < N; i++) {
      const idx = st + i;
      if (idx >= 0 && idx < n) {
        const w = win[i];
        re[i] = left[idx] * w;
        im[i] = right[idx] * w;
      } else {
        re[i] = 0;
        im[i] = 0;
      }
    }
    fft.forward(re, im);

    // ---- linha do anel + descritor de bandas do frame atual
    const row = (t % RING) * NB;
    bandE.fill(0);
    for (let o = 0; o < NB; o++) {
      const k = B0 + o;
      // |mid| verdadeiro = |(XL+XR)/2| — cancela antifase, mantém o centro
      const xkr = re[k];
      const xki = im[k];
      const mk0 = k === 0 || N === k << 1 ? k : N - k;
      const xmr = re[mk0];
      const xmi = im[mk0];
      const mMid = 0.25 * Math.hypot(xkr + xmr + xki + xmi, xki - xmi + xmr - xkr);
      ring[row + o] = mMid;
      bandE[bandOfBin[o]] += mMid * mMid;
    }
    let norm = 0;
    for (let j = 0; j < DESC_BANDS; j++) norm += bandE[j];
    norm = Math.sqrt(norm) + 1e-12;
    const drow = (t % RING) * DESC_BANDS;
    for (let j = 0; j < DESC_BANDS; j++) desc[drow + j] = Math.sqrt(bandE[j]) / norm;

    // ---- REPET-SIM: K frames mais parecidos na janela (com gap mínimo)
    let repet = false;
    const c4 = new Array<number>(SIM_K).fill(-2);
    const s4 = new Array<number>(SIM_K).fill(-1);
    if (t >= MIN_HIST) {
      const tMin = Math.max(0, t - RING + 1);
      for (let s = t - Math.max(SIM_STEP, SIM_GAP); s >= tMin; s -= SIM_STEP) {
        const ss = s % RING;
        const srow = ss * DESC_BANDS;
        let cos = 0;
        for (let j = 0; j < DESC_BANDS; j++) {
          cos += desc[drow + j] * desc[srow + j];
        }
        if (cos > c4[SIM_K - 1]) {
          // insere no top-K (s4 guarda o slot do anel)
          let pos = SIM_K - 1;
          while (pos > 0 && c4[pos - 1] < cos) {
            c4[pos] = c4[pos - 1];
            s4[pos] = s4[pos - 1];
            pos--;
          }
          c4[pos] = cos;
          s4[pos] = ss;
        }
      }
      repet = s4[SIM_K - 1] >= 0 && c4[0] >= SIM_GATE;
    }

    // ---- máscara por bin + reempacotamento
    for (let k = 0; k < half; k++) {
      const mk = k === 0 || N === k << 1 ? k : N - k; // bin espelhado (N−k mod N)
      const xkr = re[k];
      const xki = im[k];
      const xmr = re[mk];
      const xmi = im[mk];

      // XL = (Xk + conj(Xm))/2 ; XR = −i·(Xk − conj(Xm))/2
      const aL = 0.5 * (xkr + xmr);
      const bL = 0.5 * (xki - xmi);
      const aR = 0.5 * (xki + xmi);
      const bR = 0.5 * (xmr - xkr);
      const pL = aL * aL + bL * bL;
      const pR = aR * aR + bR * bR;

      // Coerência intercanal com acumulação temporal (EMA do espectro cruzado):
      // 1 = centrado (voz lead), 0 = espalhado (pads, pratos, backings)
      const crossRe = aL * aR + bL * bR;
      const crossIm = bL * aR - aL * bR;
      const pTot = pL + pR;
      xAccRe[k] += COH_ALPHA * (crossRe - xAccRe[k]);
      xAccIm[k] += COH_ALPHA * (crossIm - xAccIm[k]);
      pAcc[k] += COH_ALPHA * (pTot - pAcc[k]);
      let cEma = (2 * Math.sqrt(xAccRe[k] * xAccRe[k] + xAccIm[k] * xAccIm[k])) / (pAcc[k] + 1e-20);
      cEma = Math.max(0, Math.min(1, (cEma - COH_BIAS) / (1 - COH_BIAS)));
      // Coerência instantânea (viés de 1 frame ≈ 0,64 p/ ruído independente):
      // usada em SALTOS de energia (transientes), quando a EMA ainda carrega o
      // estado antigo — sem isso, pratos/chimbais espalhados vazavam na voz
      // pelo "fast attack" sobre estado defasado.
      const c1raw = (2 * Math.sqrt(crossRe * crossRe + crossIm * crossIm)) / (pTot + 1e-20);
      const c1 = Math.max(0, Math.min(1, (c1raw - 0.64) / 0.36));
      const c = pTot > 4 * pAcc[k] + 1e-20 ? c1 : cEma;

      // Ataque rápido, decaimento suave (estabiliza a máscara)
      let cS = cSm[k];
      cS = c > cS ? c : 0.5 * cS + 0.5 * c;
      cSm[k] = cS;

      // Largura de pan instantânea: |side|² vs |mid|² (EMA de potências)
      const sRe = 0.5 * (aL - aR);
      const sIm = 0.5 * (bL - bR);
      const midRe = 0.5 * (aL + aR);
      const midIm = 0.5 * (bL + bR);
      sAcc[k] += SIDE_ALPHA * (sRe * sRe + sIm * sIm - sAcc[k]);
      mAcc[k] += SIDE_ALPHA * (midRe * midRe + midIm * midIm - mAcc[k]);
      const smr = sAcc[k] / (mAcc[k] + 1e-20);
      const excess = smr - SIDE_THR;
      const sf = excess > 0 ? 1 / (1 + SIDE_GAMMA * excess) : 1;

      let m = Wtab[k] * cS * cS * sf;
      if (!opts.useCoherence) m = Wtab[k] * sf;

      const o = k - B0;
      if (m > 0 && repet && opts.useRepet !== false && o >= 0 && o < NB) {
        // Fundo por bin com peso de CONSISTÊNCIA: se os K candidatos concordam
        // naquele bin (spread baixo — ex.: caixa repetida no mesmo beat, baixo
        // contínuo), a média é um fundo confiável; se divergem (voz diferente
        // em cada frame), cai para o mínimo, que não contém voz alheia.
        let sum = 0;
        let mx = -1;
        let mn = 1e30;
        for (let q = 0; q < SIM_K; q++) {
          const v = ring[s4[q] * NB + o];
          sum += v;
          if (v > mx) mx = v;
          if (v < mn) mn = v;
        }
        const mean = sum / SIM_K;
        const spread = (mx - mn) / (mean + 1e-12);
        let w = 1 - spread;
        if (w < 0) w = 0;
        const bg = mn + (mean - mn) * w;
        const mMid = ring[row + o];
        if (bg > 0 && mMid > 0) {
          // Máscara de Wiener: preserva a fração de potência da voz mesmo
          // quando o fundo está em quadratura com ela no bin (a subtração
          // direta de magnitudes zerava a voz nesses bins):
          // rs = |V|/|X| = √(1 − (bg/|X|)²), com |V|² = |X|² − |B|².
          const ratio = (REPET_BETA * bg) / mMid;
          let rs = 1 - ratio * ratio;
          if (rs <= 0) rs = 0;
          else rs = Math.sqrt(rs);
          m *= rs;
        }
      }

      // Aplica a máscara em L e R e reempacota Y = Lv + i·Rv
      const LvR = aL * m;
      const LvI = bL * m;
      const RvR = aR * m;
      const RvI = bR * m;
      re[k] = LvR - RvI;
      im[k] = LvI + RvR;
      if (mk !== k) {
        re[mk] = LvR + RvI;
        im[mk] = RvR - LvI;
      }
    }

    // Síntese: IFFT + overlap-add com janela de síntese
    fft.inverse(re, im);
    for (let i = 0; i < N; i++) {
      const idx = st + i;
      if (idx >= 0 && idx < n) {
        const w = win[i] * WOLA;
        vocL[idx] += re[i] * w;
        vocR[idx] += im[i] * w;
      }
    }

    if ((t & 15) === 0) {
      if (performance.now() - lastYield > 30) {
        opts.onProgress?.((t / M) * 0.9);
        await yieldToUi();
        lastYield = performance.now();
      }
      const stop = opts.shouldStop?.();
      if (stop) throw new Error(stop === 'cancel' ? '__CANCEL__' : '__PAUSE__');
    }
  }

  // Instrumental = original − vozes (complementar exato, amostra a amostra)
  opts.onProgress?.(0.9);
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);
  const chunk = 1 << 16;
  for (let from = 0; from < n; from += chunk) {
    const to = Math.min(n, from + chunk);
    for (let i = from; i < to; i++) {
      instL[i] = left[i] - vocL[i];
      instR[i] = right[i] - vocR[i];
    }
    if (performance.now() - lastYield > 30) {
      opts.onProgress?.(0.9 + 0.1 * (to / n));
      await yieldToUi();
      lastYield = performance.now();
    }
    const stop = opts.shouldStop?.();
    if (stop) throw new Error(stop === 'cancel' ? '__CANCEL__' : '__PAUSE__');
  }
  opts.onProgress?.(1);

  return {
    vocals: { left: vocL, right: vocR, sampleRate: fs },
    instrumental: { left: instL, right: instR, sampleRate: fs },
  };
}


// ============================================================================
// Motor antigo (crossover mid/side) — mantido como fallback de segurança
// ============================================================================

/**
 * Fallback leve (memória mínima): extração do canal central via crossover.
 * Qualidade inferior (instrumentos centralizados vazam na voz), mas roda em
 * qualquer dispositivo. Usado automaticamente se o motor v3 falhar.
 */
export async function dspSeparateLegacyAsync(
  src: StereoData,
  opts: AsyncDspOpts = {},
): Promise<DspResult> {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  const mid = new Float32Array(n);
  const vocalsMono = new Float32Array(n);
  const centerLow = new Float32Array(n);
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);

  const hp1 = createBiquadFilter('highpass', fs, 110, 0.7);
  const hp2 = createBiquadFilter('highpass', fs, 110, 0.7);
  const vlp = createBiquadFilter('lowpass', fs, 15000, 0.7);
  const lp1 = createBiquadFilter('lowpass', fs, 130, 0.7);
  const lp2 = createBiquadFilter('lowpass', fs, 130, 0.7);

  const chunk = Math.max(1024, Math.floor((opts.chunkSec ?? 1) * fs));
  let lastYield = performance.now();

  for (let from = 0; from < n; from += chunk) {
    if (opts.shouldStop?.()) throw new Error(opts.shouldStop() === 'cancel' ? '__CANCEL__' : '__PAUSE__');
    const to = Math.min(n, from + chunk);

    for (let i = from; i < to; i++) mid[i] = (left[i] + right[i]) / 2;
    hp1.run(mid, from, to, vocalsMono);
    hp2.run(vocalsMono, from, to);
    vlp.run(vocalsMono, from, to);
    lp1.run(mid, from, to, centerLow);
    lp2.run(centerLow, from, to);
    for (let i = from; i < to; i++) {
      instL[i] = left[i] - mid[i] + centerLow[i];
      instR[i] = right[i] - mid[i] + centerLow[i];
    }

    if (performance.now() - lastYield > 30) {
      opts.onProgress?.(to / n);
      await yieldToUi();
      lastYield = performance.now();
    }
  }
  opts.onProgress?.(1);

  const vocals: StereoData = {
    left: vocalsMono,
    right: Float32Array.from(vocalsMono),
    sampleRate: fs,
  };
  const instrumental: StereoData = { left: instL, right: instR, sampleRate: fs };

  return { vocals, instrumental };
}

/**
 * Versão síncrona do crossover (uso pontual/compatibilidade — prefira dspSeparateAsync).
 */
export function dspSeparate(src: StereoData): DspResult {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = (left[i] + right[i]) / 2;

  const vocalsMono = biquad(mid, 'highpass', fs, 110, 0.7);
  biquadInPlace(vocalsMono, 'highpass', fs, 110, 0.7);
  biquadInPlace(vocalsMono, 'lowpass', fs, 15000, 0.7);

  const vocals: StereoData = {
    left: vocalsMono,
    right: Float32Array.from(vocalsMono),
    sampleRate: fs,
  };

  const centerLow = biquad(mid, 'lowpass', fs, 130, 0.7);
  biquadInPlace(centerLow, 'lowpass', fs, 130, 0.7);
  const instL = new Float32Array(n);
  const instR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    instL[i] = left[i] - mid[i] + centerLow[i];
    instR[i] = right[i] - mid[i] + centerLow[i];
  }
  const instrumental: StereoData = { left: instL, right: instR, sampleRate: fs };

  return { vocals, instrumental };
}

/**
 * Modo Karaokê (voz principal destacada): mantém a voz extraída + corpo grave
 * central (baixo/kick) e atenua o conteúdo lateral (backings) conforme a
 * intensidade. Com as vozes limpas do motor v3, o resultado fica muito mais
 * "a cappella + acompanhamento".
 */
export function dspKaraoke(src: StereoData, vocals: StereoData, intensityPct: number): StereoData {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;
  const keepSide = 1 - Math.max(0, Math.min(1, intensityPct / 100));

  const mid = new Float32Array(n);
  for (let i = 0; i < n; i++) mid[i] = (left[i] + right[i]) / 2;
  const centerLow = biquad(mid, 'lowpass', fs, 150, 0.6);

  const outL = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lead = vocals.left[i];
    const side = (left[i] - right[i]) / 2;
    outL[i] = lead + centerLow[i] * 0.3 + side * keepSide;
  }
  return { left: outL, right: Float32Array.from(outL), sampleRate: fs };
}

// ============================================================================
// Stems extras (DSP) — HPSS (Harmonic-Percussive Source Separation)
// ============================================================================

export interface DspStemsResult {
  drums: StereoData;
  bass: StereoData;
  other: StereoData;
}

export interface DspStemsOpts {
  onProgress?: (pct: number) => void;
  shouldStop?: () => boolean | null | 'cancel' | 'pause';
}

/** Mediana de até 17 valores (insertion sort — rápido para janelas pequenas). */
function medianOf(buf: Float32Array, count: number): number {
  for (let i = 1; i < count; i++) {
    const v = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > v) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = v;
  }
  return count & 1 ? buf[count >> 1] : 0.5 * (buf[count >> 1] + buf[(count >> 1) - 1]);
}

/**
 * Stems extras do motor DSP, por HPSS (Fitzgerald 2010):
 *
 * 1. STFT do canal MID (L+R)/2 → matriz de magnitudes.
 * 2. Máscara percussiva de Wiener por bin: P²/(P²+H²), onde P = mediana ao
 *    longo das FREQUÊNCIAS (ataques são consistentes no tempo, picos no eixo
 *    das frequências) e H = mediana ao longo do TEMPO (notas sustentam no
 *    tempo, picos no eixo do tempo). Bateria = original × máscara.
 * 3. Residual harmônico = original − bateria; dividido por crossover:
 *    Baixo = LP 150 Hz (24 dB/oct), Outros = residual − baixo (violão,
 *    teclado, pads, metais harmônicos).
 *
 * Qualidade inferior ao motor IA (é heurística), mas roda localmente em
 * segundos e dá uma noção boa de bateria/baixo para estudo e karaokê.
 * A máscara é aplicada IGUAL em L e R (mesma técnica do motor vocal v3).
 */
export async function dspExtendedStemsAsync(
  src: StereoData,
  opts: DspStemsOpts = {},
): Promise<DspStemsResult> {
  const { left, right, sampleRate: fs } = src;
  const n = left.length;

  // Áudio muito curto: sem contexto temporal para as medianas.
  if (n < 32768) throw new Error('áudio curto demais para stems extras');

  const N = 4096;
  const H = 1024; // 75% de overlap → WOLA constante (Hann² = 1,5)
  const half = N / 2 + 1;
  const WOLA = 2 / 3;

  const M = Math.floor(n / H) + 1;
  // Guarda de memória: a matriz de magnitudes não pode estourar a RAM
  // (~45 M floats = 180 MB; equivale a ~8,5 min de áudio a 44,1 kHz).
  if (M * half > 45_000_000) throw new Error('áudio longo demais para stems extras');

  // ---- matriz de magnitudes do MID (passada 1)
  const mag = new Float32Array(M * half);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const fft = new FFT(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);

  let lastYield = performance.now();
  const stopErr = () => new Error(opts.shouldStop?.() === 'cancel' ? '__CANCEL__' : '__PAUSE__');

  for (let t = 0; t < M; t++) {
    const st = t * H - N;
    for (let i = 0; i < N; i++) {
      const idx = st + i;
      re[i] = idx >= 0 && idx < n ? (left[idx] + right[idx]) * 0.5 * win[i] : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    const row = t * half;
    for (let k = 0; k < half; k++) mag[row + k] = Math.hypot(re[k], im[k]);
    if ((t & 15) === 0) {
      if (performance.now() - lastYield > 30) {
        opts.onProgress?.((t / M) * 0.35);
        await yieldToUi();
        lastYield = performance.now();
      }
      if (opts.shouldStop?.()) throw stopErr();
    }
  }

  // ---- máscara percussiva + síntese (passada 2)
  const drumsL = new Float32Array(n);
  const drumsR = new Float32Array(n);
  const pRow = new Float32Array(half); // mediana em frequência do frame atual
  const med = new Float32Array(17);
  const RAD = 8; // raio das medianas (17 bins ≈ 183 Hz; 17 frames ≈ 394 ms)

  for (let t = 0; t < M; t++) {
    const st = t * H - N;
    const row = t * half;

    // Mediana em frequência (picos espectrais = percussão)
    for (let k = 0; k < half; k++) {
      const k0 = Math.max(0, k - RAD);
      const k1 = Math.min(half - 1, k + RAD);
      let c = 0;
      for (let q = k0; q <= k1; q++) med[c++] = mag[row + q];
      pRow[k] = medianOf(med, c);
    }

    // STFT empacotado do original: re = L, im = R (mesma técnica do motor v3)
    for (let i = 0; i < N; i++) {
      const idx = st + i;
      if (idx >= 0 && idx < n) {
        re[i] = left[idx] * win[i];
        im[i] = right[idx] * win[i];
      } else {
        re[i] = 0;
        im[i] = 0;
      }
    }
    fft.forward(re, im);

    for (let k = 0; k < half; k++) {
      // Mediana no tempo (notas sustentam = harmônico)
      const t0 = Math.max(0, t - RAD);
      const t1 = Math.min(M - 1, t + RAD);
      let c = 0;
      for (let q = t0; q <= t1; q++) med[c++] = mag[q * half + k];
      const h = medianOf(med, c);
      const p = pRow[k];
      // Máscara de Wiener com leve realce de contraste
      const denom = p * p + h * h + 1e-12;
      let m = (p * p) / denom;
      m = Math.min(1, m * 1.15);
      re[k] *= m;
      im[k] *= m;
      const mk = N - k;
      if (mk !== k && mk > k && mk < N) {
        re[mk] *= m;
        im[mk] *= m;
      }
    }

    fft.inverse(re, im);
    for (let i = 0; i < N; i++) {
      const idx = st + i;
      if (idx >= 0 && idx < n) {
        const w = win[i] * WOLA;
        drumsL[idx] += re[i] * w;
        drumsR[idx] += im[i] * w;
      }
    }

    if ((t & 7) === 0) {
      if (performance.now() - lastYield > 30) {
        opts.onProgress?.(0.35 + (t / M) * 0.55);
        await yieldToUi();
        lastYield = performance.now();
      }
      if (opts.shouldStop?.()) throw stopErr();
    }
  }

  // ---- residual harmônico = original − bateria; crossover baixo/outros
  opts.onProgress?.(0.92);
  const resL = new Float32Array(n);
  const resR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    resL[i] = left[i] - drumsL[i];
    resR[i] = right[i] - drumsR[i];
  }
  // Baixo: LP 150 Hz ×2 cascades (24 dB/oct) — o kick fica na bateria (HPSS),
  // então o que sobra aqui é baixo elétrico/sintetizado/sub-grave.
  const bassL = biquad(resL, 'lowpass', fs, 150, 0.7);
  biquadInPlace(bassL, 'lowpass', fs, 150, 0.7);
  const bassR = biquad(resR, 'lowpass', fs, 150, 0.7);
  biquadInPlace(bassR, 'lowpass', fs, 150, 0.7);
  // Outros: residual − baixo (reaproveita os buffers do residual)
  for (let i = 0; i < n; i++) {
    resL[i] -= bassL[i];
    resR[i] -= bassR[i];
  }
  opts.onProgress?.(1);

  return {
    drums: { left: drumsL, right: drumsR, sampleRate: fs },
    bass: { left: bassL, right: bassR, sampleRate: fs },
    other: { left: resL, right: resR, sampleRate: fs },
  };
}
