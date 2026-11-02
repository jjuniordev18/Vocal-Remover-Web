// Filtros biquad (fórmulas RBJ cookbook) aplicados direto em Float32Array — sem AudioContext.

export type BiquadType = 'lowpass' | 'highpass' | 'bandpass';

interface Coeffs {
  b0: number; b1: number; b2: number; a1: number; a2: number;
}

function coeffs(type: BiquadType, fs: number, f0: number, q = 0.707): Coeffs {
  const w0 = (2 * Math.PI * Math.min(f0, fs / 2 - 100)) / fs;
  const cosw0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  switch (type) {
    case 'lowpass': {
      b0 = (1 - cosw0) / 2;
      b1 = 1 - cosw0;
      b2 = (1 - cosw0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosw0;
      a2 = 1 - alpha;
      break;
    }
    case 'highpass': {
      b0 = (1 + cosw0) / 2;
      b1 = -(1 + cosw0);
      b2 = (1 + cosw0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosw0;
      a2 = 1 - alpha;
      break;
    }
    case 'bandpass': {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosw0;
      a2 = 1 - alpha;
      break;
    }
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Aplica o filtro in-place sobre x. */
export function biquadInPlace(x: Float32Array, type: BiquadType, fs: number, f0: number, q = 0.707): Float32Array {
  const c = coeffs(type, fs, f0, q);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xn = x[i];
    const yn = c.b0 * xn + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = xn; y2 = y1; y1 = yn;
    x[i] = yn;
  }
  return x;
}

/**
 * Filtro biquad COM ESTADO — permite processar o áudio em blocos (chunks)
 * carregando x1/x2/y1/y2 de um bloco para o próximo. O resultado é idêntico
 * ao de `biquadInPlace` sobre o array inteiro, mas permite ceder a thread
 * entre blocos para a UI não travar.
 */
export interface StatefulBiquad {
  /** Processa o intervalo [from, to) de `input`, escrevendo em `output` (pode ser o mesmo array). */
  run(input: Float32Array, from: number, to: number, output?: Float32Array): void;
  reset(): void;
}

export function createBiquadFilter(type: BiquadType, fs: number, f0: number, q = 0.707): StatefulBiquad {
  const c = coeffs(type, fs, f0, q);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return {
    run(input, from, to, output) {
      const out = output ?? input;
      for (let i = from; i < to; i++) {
        const xn = input[i];
        const yn = c.b0 * xn + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
        x2 = x1; x1 = xn; y2 = y1; y1 = yn;
        out[i] = yn;
      }
    },
    reset() { x1 = 0; x2 = 0; y1 = 0; y2 = 0; },
  };
}

/** Aplica o filtro criando um novo buffer (forward + reverse para fase linear aproximada). */
export function biquad(x: Float32Array, type: BiquadType, fs: number, f0: number, q = 0.707, phaseLinear = false): Float32Array {
  const y = biquadInPlace(Float32Array.from(x), type, fs, f0, q);
  if (!phaseLinear) return y;
  biquadInPlace(y.reverse(), type, fs, f0, q);
  return y.reverse();
}

/** Soma y em x (x += y * g) */
export function addTo(x: Float32Array, y: Float32Array, g = 1, from = 0): void {
  const n = Math.min(x.length - from, y.length);
  for (let i = 0; i < n; i++) x[from + i] += y[i] * g;
}
